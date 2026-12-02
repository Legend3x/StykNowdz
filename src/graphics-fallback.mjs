/**
 * When the canvas stops asking for WebGPU. Some drivers (seen on Linux, where Electron's WebGPU is an opt-in over
 * Vulkan: desktop/gpu-switches.cjs) lose the WebGPU device again soon after every reconnect, and the canvas would keep
 * showing "Reconnecting your canvas" with each retry. A second loss within `within` of the one before, or a reconnect
 * that fails outright, switches this session's canvas to WebGL2 (engine-stage.mjs `webgl2`), which draws the same
 * frames through the browser's older path. A restart tries WebGPU again.
 */
export function graphicsFallback({within = 60_000, now = () => performance.now()} = {}) {
  let lastLoss = -Infinity, webgl2 = false, notice = false;
  const switchOver = () => { if (webgl2) return false; webgl2 = notice = true; return true; };
  return {
    /** Whether the next canvas starts on WebGL2. */
    get webgl2() { return webgl2; },
    /** The WebGPU device was lost; true when this loss switched the canvas over. */
    lost() { const at = now(), again = at - lastLoss < within; lastLoss = at; return again ? switchOver() : false; },
    /** A reconnect failed; true when this switched the canvas over. */
    failed: switchOver,
    /** True once, after a switch: the canvas came back on WebGL2 and the person is told why. */
    takeNotice() { const was = notice; notice = false; return was; },
  };
}
