//! The programs a motion page is filmed with, as the machine has them:
//! its Chrome (or Chromium, or Edge) to draw the frames and its ffmpeg
//! to make the film. Hark ships neither and fetches neither.
//!
//! What they are started with is decided in `domain::motion_film`; this
//! only starts them, waits, and ends them when asked or when they take
//! too long.

use crate::domain::motion_film as film;
use crate::ports::{FilmEncoder, FilmTools};
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// How often a running program is looked at.
const TICK: Duration = Duration::from_millis(40);
/// The longest one launch of the browser may take to draw a sheet.
const SHOT_BUDGET: Duration = Duration::from_secs(120);
/// How much of what the encoder complained about is kept.
const SAID_BYTES: usize = 2000;
/// A sheet's pixels are large on purpose; a picture past this is not one of Hark's.
const MAX_PICTURE_BYTES: usize = 512 * 1024 * 1024;

/// Where the two programs are on this machine, when they are.
#[derive(Debug, Clone, Default)]
pub struct Found {
    pub chrome: Option<String>,
    pub ffmpeg: Option<String>,
}

/// Look for the browser and the encoder in the places `domain::motion_film` names.
pub fn locate() -> Found {
    let os = std::env::consts::OS;
    let path = std::env::var("PATH").unwrap_or_default();
    let home = dirs::home_dir().map(|h| h.to_string_lossy().to_string()).unwrap_or_default();
    let exists = |p: &str| Path::new(p).is_file();
    Found {
        chrome: film::find(&film::chrome_candidates(os, &home, &path), exists),
        ffmpeg: film::find(&film::ffmpeg_candidates(os, &path), exists),
    }
}

/// The two programs, found.
pub struct Tools {
    pub chrome: String,
    pub ffmpeg: String,
}

impl FilmTools for Tools {
    fn shoot(&self, args: &[String], stop: &AtomicBool) -> Result<(), String> {
        let mut child = Command::new(&self.chrome)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("{}: {e}", self.chrome))?;
        let started = Instant::now();
        loop {
            match child.try_wait() {
                Ok(Some(status)) if status.success() => return Ok(()),
                Ok(Some(status)) => return Err(format!("the browser ended with {status}")),
                Ok(None) => {}
                Err(e) => return Err(e.to_string()),
            }
            let late = started.elapsed() > SHOT_BUDGET;
            if late || stop.load(Ordering::SeqCst) {
                let _ = child.kill();
                let _ = child.wait();
                return Err(if late { "the browser took too long to draw".into() } else { "stopped".into() });
            }
            std::thread::sleep(TICK);
        }
    }

    fn pixels(&self, png: &Path) -> Result<(u32, u32, Vec<u8>), String> {
        read_rgb(png)
    }

    fn encoder(&self, args: &[String]) -> Result<Box<dyn FilmEncoder>, String> {
        let mut child = Command::new(&self.ffmpeg)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("{}: {e}", self.ffmpeg))?;
        let input = child.stdin.take().ok_or("ffmpeg has no input")?;
        // What it complains about is read as it comes, so it never waits on a full pipe.
        let mut err = child.stderr.take().ok_or("ffmpeg has no output")?;
        let said = std::thread::spawn(move || {
            let mut all = Vec::new();
            let mut chunk = [0u8; 4096];
            while let Ok(n) = err.read(&mut chunk) {
                if n == 0 {
                    break;
                }
                if all.len() < SAID_BYTES {
                    all.extend_from_slice(&chunk[..n.min(SAID_BYTES - all.len())]);
                }
            }
            String::from_utf8_lossy(&all).trim().to_string()
        });
        Ok(Box::new(Encoder { child, input: Some(input), said: Some(said) }))
    }
}

struct Encoder {
    child: Child,
    input: Option<ChildStdin>,
    said: Option<std::thread::JoinHandle<String>>,
}

impl Encoder {
    fn said(&mut self) -> String {
        self.said.take().and_then(|s| s.join().ok()).unwrap_or_default()
    }
}

impl FilmEncoder for Encoder {
    fn frame(&mut self, rgb: &[u8]) -> Result<(), String> {
        let wrote = self.input.as_mut().ok_or("ffmpeg is closed")?.write_all(rgb);
        if wrote.is_err() {
            // It hung up: what it said is the reason.
            self.input = None;
            let _ = self.child.wait();
            let said = self.said();
            return Err(if said.is_empty() { "ffmpeg stopped taking frames".into() } else { format!("ffmpeg: {said}") });
        }
        Ok(())
    }

    fn finish(mut self: Box<Self>) -> Result<(), String> {
        // Closing its input is how it learns the film is over.
        self.input = None;
        let status = self.child.wait().map_err(|e| e.to_string())?;
        let said = self.said();
        if status.success() {
            Ok(())
        } else if said.is_empty() {
            Err(format!("ffmpeg ended with {status}"))
        } else {
            Err(format!("ffmpeg: {said}"))
        }
    }

    fn abandon(mut self: Box<Self>) {
        self.input = None;
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// A png as rgb rows. The browser writes rgb or rgba, eight bits each;
/// anything else is not a picture it took.
fn read_rgb(path: &Path) -> Result<(u32, u32, Vec<u8>), String> {
    let file = std::fs::File::open(path).map_err(|_| "the browser handed over no picture".to_string())?;
    let mut decoder = png::Decoder::new(std::io::BufReader::new(file));
    decoder.set_limits(png::Limits { bytes: MAX_PICTURE_BYTES });
    let mut reader = decoder.read_info().map_err(|e| e.to_string())?;
    let size = reader.output_buffer_size().filter(|n| *n <= MAX_PICTURE_BYTES).ok_or("the picture is too large")?;
    let mut buf = vec![0u8; size];
    let info = reader.next_frame(&mut buf).map_err(|e| e.to_string())?;
    buf.truncate(info.buffer_size());
    if info.bit_depth != png::BitDepth::Eight {
        return Err("the picture is not eight bits a colour".into());
    }
    let rgb = match info.color_type {
        png::ColorType::Rgb => buf,
        png::ColorType::Rgba => buf.as_chunks::<4>().0.iter().flat_map(|p| [p[0], p[1], p[2]]).collect(),
        other => return Err(format!("the picture is {other:?}, not rgb")),
    };
    Ok((info.width, info.height, rgb))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_png(path: &Path, width: u32, height: u32, color: png::ColorType, data: &[u8]) {
        let mut encoder = png::Encoder::new(std::io::BufWriter::new(std::fs::File::create(path).unwrap()), width, height);
        encoder.set_color(color);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.write_header().unwrap().write_image_data(data).unwrap();
    }

    #[test]
    fn reads_a_picture_as_rgb_rows() {
        let dir = tempfile::tempdir().unwrap();
        let rgb = dir.path().join("rgb.png");
        write_png(&rgb, 2, 2, png::ColorType::Rgb, &[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
        assert_eq!(read_rgb(&rgb).unwrap(), (2, 2, vec![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
        // The alpha a browser may write is dropped.
        let rgba = dir.path().join("rgba.png");
        write_png(&rgba, 2, 1, png::ColorType::Rgba, &[1, 2, 3, 255, 4, 5, 6, 255]);
        assert_eq!(read_rgb(&rgba).unwrap(), (2, 1, vec![1, 2, 3, 4, 5, 6]));
    }

    #[test]
    fn says_so_when_there_is_no_picture_or_it_is_not_one() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(read_rgb(&dir.path().join("none.png")).unwrap_err(), "the browser handed over no picture");
        let junk = dir.path().join("junk.png");
        std::fs::write(&junk, b"<html>not a picture</html>").unwrap();
        assert!(read_rgb(&junk).is_err());
        let grey = dir.path().join("grey.png");
        write_png(&grey, 1, 1, png::ColorType::Grayscale, &[7]);
        assert!(read_rgb(&grey).unwrap_err().contains("not rgb"));
    }

    /// The encoder is whatever program the path names: a shell script
    /// stands in for ffmpeg, to see the frames arrive and the end told.
    #[cfg(unix)]
    #[test]
    fn feeds_the_encoder_and_hears_how_it_ended() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let script = dir.path().join("enc.sh");
        std::fs::write(&script, "#!/bin/sh\nif [ \"$1\" = fail ]; then echo 'no such encoder' >&2; exit 3; fi\ncat > \"$1\"\n").unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        let tools = Tools { chrome: "/nonexistent/chrome".into(), ffmpeg: script.to_string_lossy().to_string() };

        let out = dir.path().join("out.raw");
        let mut enc = tools.encoder(&[out.to_string_lossy().to_string()]).unwrap();
        enc.frame(&[1, 2, 3]).unwrap();
        enc.frame(&[4, 5, 6]).unwrap();
        enc.finish().unwrap();
        assert_eq!(std::fs::read(&out).unwrap(), vec![1, 2, 3, 4, 5, 6]);

        let enc = tools.encoder(&["fail".to_string()]).unwrap();
        assert_eq!(enc.finish().unwrap_err(), "ffmpeg: no such encoder");

        // A browser that is not there is named.
        let err = tools.shoot(&[], &AtomicBool::new(false)).unwrap_err();
        assert!(err.starts_with("/nonexistent/chrome:"), "{err}");
    }

    /// The real browser of this machine draws the demo's kind of page:
    /// run by hand (`cargo test -p hark-core real_browser -- --ignored`),
    /// with HARK_FILM_OUT naming a folder to keep three frames in.
    #[test]
    #[ignore]
    fn real_browser_draws_the_frames() {
        use crate::app::motion_film::film as run;
        use sha2::Digest as _;
        use std::sync::{Arc, Mutex};
        let found = locate();
        let chrome = found.chrome.expect("no Chrome, Chromium or Edge on this machine");
        let page = std::env::var("HARK_FILM_PAGE").ok().and_then(|p| std::fs::read_to_string(p).ok()).unwrap_or_else(|| {
            "<!doctype html><html><head><style>section{background:#123;color:#fff;font:600 80px sans-serif;display:flex;align-items:center;justify-content:center}.in{animation:in 1s linear both}@keyframes in{from{opacity:.2}to{opacity:1}}</style></head><body><section data-scene=\"One\" data-duration=\"1\"><h1 class=\"in\">One</h1></section><section data-scene=\"Two\" data-duration=\"1\" style=\"background:#531\"><h1 class=\"in\">Two</h1></section></body></html>".to_string()
        });
        let keep = std::env::var("HARK_FILM_OUT").ok();

        /// Stands in for ffmpeg: counts the frames, keeps a few as pngs.
        struct Keep {
            n: Arc<Mutex<u32>>,
            blank: Arc<Mutex<u32>>,
            sum: Arc<Mutex<sha2::Sha256>>,
            dir: Option<String>,
            out: String,
        }
        impl FilmEncoder for Keep {
            fn frame(&mut self, rgb: &[u8]) -> Result<(), String> {
                let mut n = self.n.lock().unwrap();
                if rgb.as_chunks::<3>().0.iter().all(|p| p[..] == rgb[..3]) {
                    *self.blank.lock().unwrap() += 1;
                }
                self.sum.lock().unwrap().update(rgb);
                if let Some(dir) = &self.dir {
                    if *n % 12 == 6 {
                        write_png(&Path::new(dir).join(format!("frame-{:04}.png", *n)), film::STAGE_W, film::STAGE_H, png::ColorType::Rgb, rgb);
                    }
                }
                *n += 1;
                Ok(())
            }
            fn finish(self: Box<Self>) -> Result<(), String> {
                std::fs::write(&self.out, b"not a film: the encoder was not run").map_err(|e| e.to_string())
            }
            fn abandon(self: Box<Self>) {}
        }
        struct Real {
            tools: Tools,
            n: Arc<Mutex<u32>>,
            blank: Arc<Mutex<u32>>,
            sum: Arc<Mutex<sha2::Sha256>>,
            dir: Option<String>,
        }
        impl FilmTools for Real {
            fn shoot(&self, args: &[String], stop: &AtomicBool) -> Result<(), String> {
                self.tools.shoot(args, stop)
            }
            fn pixels(&self, png: &Path) -> Result<(u32, u32, Vec<u8>), String> {
                self.tools.pixels(png)
            }
            fn encoder(&self, args: &[String]) -> Result<Box<dyn FilmEncoder>, String> {
                Ok(Box::new(Keep { n: self.n.clone(), blank: self.blank.clone(), sum: self.sum.clone(), dir: self.dir.clone(), out: args.last().unwrap().clone() }))
            }
        }

        let dir = tempfile::tempdir().unwrap();
        let n = Arc::new(Mutex::new(0));
        let blank = Arc::new(Mutex::new(0));
        let sum = Arc::new(Mutex::new(<sha2::Sha256 as sha2::Digest>::new()));
        let real = Real { tools: Tools { chrome, ffmpeg: String::new() }, n: n.clone(), blank: blank.clone(), sum: sum.clone(), dir: keep };
        let workers = std::env::var("HARK_FILM_WORKERS").ok().and_then(|w| w.parse().ok()).unwrap_or(3);
        let started = Instant::now();
        let plan = run(&real, &page, dir.path(), &dir.path().join("out.mp4"), workers, &AtomicBool::new(false), &|_, _| {}).unwrap();
        let print: String = sha2::Digest::finalize(sum.lock().unwrap().clone()).iter().take(8).map(|b| format!("{b:02x}")).collect();
        eprintln!("{} frames of {} ms drawn by {workers} browsers in {:.1} s, every pixel of them hashing to {print}", plan.frames, plan.total_ms, started.elapsed().as_secs_f32());
        assert_eq!(*n.lock().unwrap(), plan.frames);
        // A frame the browser had not drawn yet is one flat colour: the sheet behind it.
        assert_eq!(*blank.lock().unwrap(), 0, "frames left undrawn");
    }
}
