//! StykNowdz: the stage shows the frame being edited as the scene camera sees it (docs/LAYOUT-VIEW.md, "The stage matches the shot").
//!
//! The editing view draws the whole stage, not through the camera's own view matrix, but every layer at a distance, turned camera and 3D
//! model is where the shot has it: inside the camera's frame the stage is the shot, as it is when the playhead is dragged. What the
//! camera does to each object is [`styk_eval::parallax::resolve`]'s, which a prepared frame holds too. The session's frame holds it
//! ([`Editor::see_as_shot`]), so its scene is built once for the stage, the interface and the commands, each object in its own space;
//! the stage's draw list places the objects, and the interface is sent them placed, with the maps that did it
//! (`styk_eval::geometry::interface::PLACED`), by which it gives the commands points of the figure's own space.

use styk_doc::Value;
use styk_eval::doc::Camera;
use styk_eval::eval::{Frame, Prepared};

use crate::Editor;

/// The cameras a frame is seen through: the one its record holds, and where it travels to (the clips that follow figures).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Cameras {
    pub authored: Option<Camera>,
    pub travel: Option<Camera>,
}

impl Editor {
    /// Whether the interface shows the frame as the scene camera sees it: `asShot` of the view a call comes with. A view that does not
    /// say leaves it as it was.
    pub(crate) fn set_as_shot(&mut self, view: &Value) {
        if let Some(Value::Bool(on)) = view.get("asShot") {
            self.as_shot = *on;
        }
    }

    /// Gives `frame`, typed from a record at `tick`, what the scene camera does to its objects, when the interface shows it so: a 3D
    /// Nowdz model is then built in the perspective of where it stands.
    pub(crate) fn see_as_shot(&self, frame: &mut Frame, prepared: &Prepared, tick: f64) -> Option<Cameras> {
        if !self.as_shot {
            return None;
        }
        let authored = frame.camera;
        let travel = prepared.travel(authored, tick);
        frame.parallax = styk_eval::parallax::resolve(&prepared.doc, frame, travel.as_ref());
        if !prepared.doc.camera_motion.is_empty() {
            frame.camera = styk_eval::camera::at_time(travel, &prepared.doc.camera_motion, tick, prepared.doc.fps);
        }
        Some(Cameras { authored, travel })
    }
}
