import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,rmdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
const {AudioService}=createRequire(import.meta.url)('../desktop/audio-service.cjs');
test('audio IPC rejects invalid sizes, concurrent jobs, incomplete files, and cleans cancellation',async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'styk-audio-test-'));
  const service=new AudioService({encoderPath:path.join(directory,'unused-encoder.exe'),tempRoot:directory});
  try{
    await assert.rejects(service.begin({size:33*1024*1024}),/32 MiB/);
    const first=await service.begin({size:4});await assert.rejects(service.begin({size:4}),/current audio/);
    await service.write(first.token,new Uint8Array([1,2]));await assert.rejects(service.finish(first.token),/incomplete/);assert.equal(service.jobs.size,0);assert.deepEqual(await readdir(directory),[]);
    const second=await service.begin({size:4});await assert.rejects(service.write(second.token,new Uint8Array(5)),/Invalid/);assert.deepEqual(await readdir(directory),[]);
    const third=await service.begin({size:4});await service.write(third.token,new Uint8Array([1,2,3,4]));assert.deepEqual(await service.cancel(third.token),{cancelled:true});assert.equal(service.jobs.size,0);
    await assert.rejects(service.read(third.token),/no longer active/);assert.deepEqual(await readdir(directory),[]);
  }finally{await service.dispose();await rmdir(directory);}
});
test('lip sync decodes the recording for speech, hears it beside an import, and cleans up',{skip:process.platform==='win32'},async()=>{
  const {writeFile,chmod,rm,readFile}=await import('node:fs/promises');
  const directory=await mkdtemp(path.join(os.tmpdir(),'styk-speech-test-')),temporary=path.join(directory,'temporary'),heard=path.join(directory,'heard.txt');
  const program=async(name,text)=>{const file=path.join(directory,name);await writeFile(file,`#!/bin/sh\n${text}\n`);await chmod(file,0o755);return file;};
  const encoder=await program('encoder',`for last; do :; done; echo "$@" > "${heard}"; head -c 32044 /dev/zero > "$last"`);
  const lips=await program('lips',`echo "$@" >> "${heard}"; while [ "$1" != --output ]; do shift; done; echo '{"mouthCues":[{"start":0,"end":0.4,"value":"X"},{"start":0.4,"end":1,"value":"D"}]}' > "$2"`);
  const make=options=>new AudioService({encoderPath:encoder,lipSyncPath:lips,tempRoot:temporary,...options}),services=[];
  const hear=async(service,options)=>{services.push(service);const {token}=await service.begin({size:2,speech:true});await service.write(token,new Uint8Array([1,2]));return service.lipSync(token,options);};
  try{
    const service=make(),sound=await service.begin({size:4});
    assert.deepEqual(await hear(service),[{start:0,value:'X'},{start:.4,value:'D'}],'an import waiting does not keep it from listening');
    const [decode,listen]=(await readFile(heard,'utf8')).trim().split('\n');assert.match(decode,/-ar 16000 -ac 1 /);assert.match(listen,/--recognizer pocketSphinx decoded\.wav$/);
    await service.cancel(sound.token);
    await hear(service,{language:'any'});assert.match(await readFile(heard,'utf8'),/--recognizer phonetic /);
    await assert.rejects(hear(make({lipSyncPath:path.join(directory,'gone')})),/missing from this copy/);
    await assert.rejects(hear(make({lipSyncPath:await program('fails','echo "no speech data" >&2; exit 1')})),/could not hear this recording\. no speech data/);
    await assert.rejects(hear(make({encoderPath:await program('long',`for last; do :; done; head -c 19300000 /dev/zero > "$last"`)})),/up to ten minutes/);
    assert.equal(service.jobs.size,0);assert.deepEqual(await readdir(temporary),[]);
  }finally{await Promise.all(services.map(service=>service.dispose()));await rm(directory,{recursive:true});}
});
