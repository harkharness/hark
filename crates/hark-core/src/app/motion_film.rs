//! Filming a motion page: the browser draws the frames, sheet by sheet,
//! and the encoder makes the film of them.
//!
//! Everything the programs are told comes from `domain::motion_film`:
//! the file they open is the guarded one, never the page as written.
//! The work happens in a folder the caller owns and throws away; the
//! film only reaches its place when it is whole.

use crate::domain::motion_film::{self as film, Plan, Refusal, FPS, SHEET_COLS, SHEET_ROWS, STAGE_H, STAGE_W};
use crate::ports::FilmTools;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering};
use std::sync::Mutex;

/// How a film did not get made.
#[derive(Debug, PartialEq)]
pub enum FilmError {
    /// The page makes no film (no scenes, or too long).
    Refused(Refusal),
    /// The person stopped it.
    Cancelled,
    /// A program failed; what it said.
    Failed(String),
}

/// The name of the guarded page inside the work folder.
const PAGE: &str = "film.html";

/// Film `html` into `dest`, working inside `work` (an empty folder of
/// the caller's). `workers` browsers draw at once. `progress` hears how
/// many steps are done of how many: a frame is two, drawn and encoded.
pub fn film(
    tools: &dyn FilmTools,
    html: &str,
    work: &Path,
    dest: &Path,
    workers: usize,
    stop: &AtomicBool,
    progress: &(dyn Fn(u32, u32) + Sync),
) -> Result<Plan, FilmError> {
    let plan = film::plan(html, FPS).map_err(FilmError::Refused)?;
    let steps = plan.frames * 2;
    let failed = |e: std::io::Error| FilmError::Failed(e.to_string());
    let text = |p: &Path| p.to_string_lossy().to_string();
    std::fs::write(work.join(PAGE), film::filmed_document(html)).map_err(failed)?;

    let sheets = plan.sheets(SHEET_COLS * SHEET_ROWS);
    for (i, (first, count)) in sheets.iter().enumerate() {
        let times: Vec<u64> = (*first..first + count).map(|n| plan.frame_ms(n)).collect();
        std::fs::write(work.join(format!("sheet-{i}.html")), film::sheet_document(PAGE, &times, SHEET_COLS)).map_err(failed)?;
    }

    // First, that this browser draws what Hark gives it.
    if stop.load(Ordering::SeqCst) {
        return Err(FilmError::Cancelled);
    }
    std::fs::write(work.join("probe.html"), film::probe_document()).map_err(failed)?;
    let probe = work.join("probe.png");
    let args = film::chrome_args(&text(&probe), &text(&work.join("profile-0")), &film::file_url(&text(&work.join("probe.html"))), film::PROBE_W, film::PROBE_H);
    tools.shoot(&args, stop).map_err(|e| if stop.load(Ordering::SeqCst) { FilmError::Cancelled } else { FilmError::Failed(e) })?;
    let (width, height, rgb) = tools.pixels(&probe).map_err(FilmError::Failed)?;
    if !film::is_probe(width, height, &rgb) {
        return Err(FilmError::Failed("the browser could not open the film's files (one that runs shut in a sandbox of its own, as a snap does, cannot read them)".into()));
    }

    // The pictures: each worker takes the next sheet, with a profile of its own.
    let next = AtomicUsize::new(0);
    let drawn = AtomicU32::new(0);
    let broke: Mutex<Option<String>> = Mutex::new(None);
    progress(0, steps);
    std::thread::scope(|scope| {
        for worker in 0..workers.clamp(1, sheets.len().max(1)) {
            let (next, drawn, broke, sheets, text) = (&next, &drawn, &broke, &sheets, &text);
            scope.spawn(move || loop {
                let i = next.fetch_add(1, Ordering::SeqCst);
                if i >= sheets.len() || stop.load(Ordering::SeqCst) || broke.lock().map(|b| b.is_some()).unwrap_or(true) {
                    return;
                }
                let (width, height) = film::sheet_size(sheets[i].1, SHEET_COLS);
                let args = film::chrome_args(
                    &text(&work.join(format!("sheet-{i}.png"))),
                    &text(&work.join(format!("profile-{worker}"))),
                    &film::file_url(&text(&work.join(format!("sheet-{i}.html")))),
                    width,
                    height,
                );
                match tools.shoot(&args, stop) {
                    Ok(()) => progress(drawn.fetch_add(sheets[i].1, Ordering::SeqCst) + sheets[i].1, steps),
                    Err(e) => {
                        if let Ok(mut b) = broke.lock() {
                            b.get_or_insert(e);
                        }
                        return;
                    }
                }
            });
        }
    });
    if stop.load(Ordering::SeqCst) {
        return Err(FilmError::Cancelled);
    }
    if let Some(e) = broke.into_inner().ok().flatten() {
        return Err(FilmError::Failed(e));
    }

    // The film: the frames in order, cut out of their sheets.
    let whole = work.join("film.mp4");
    let args = film::ffmpeg_args(plan.fps, STAGE_W, STAGE_H, &text(&whole)).map_err(FilmError::Failed)?;
    let mut encoder = tools.encoder(&args).map_err(FilmError::Failed)?;
    let mut encoded = 0;
    for (i, (_, count)) in sheets.iter().enumerate() {
        if stop.load(Ordering::SeqCst) {
            encoder.abandon();
            return Err(FilmError::Cancelled);
        }
        let step = (|| {
            let (width, height, rgb) = tools.pixels(&work.join(format!("sheet-{i}.png")))?;
            if (width, height) != film::sheet_size(*count, SHEET_COLS) || rgb.len() != width as usize * height as usize * 3 {
                return Err(format!("the browser drew a picture of another size ({width}×{height})"));
            }
            for n in 0..*count {
                let frame = film::tile(&rgb, width, SHEET_COLS, n, STAGE_W, STAGE_H).ok_or("a frame is missing from its sheet")?;
                encoder.frame(&frame)?;
            }
            Ok::<(), String>(())
        })();
        if let Err(e) = step {
            encoder.abandon();
            return Err(FilmError::Failed(e));
        }
        encoded += count;
        progress(plan.frames + encoded, steps);
    }
    encoder.finish().map_err(FilmError::Failed)?;
    std::fs::copy(&whole, dest).map_err(failed)?;
    Ok(plan)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ports::FilmEncoder;
    use std::sync::Arc;

    /// A browser and an encoder that are not there: what they were told
    /// is kept, each sheet's frames say their number in their first pixel.
    #[derive(Default)]
    struct Fake {
        shots: Mutex<Vec<Vec<String>>>,
        frames: Arc<Mutex<Vec<(usize, u8)>>>,
        encoders: Mutex<Vec<Vec<String>>>,
        ended: Arc<Mutex<Vec<&'static str>>>,
        shoot_fails: bool,
        wrong_size: bool,
        cannot_read: bool,
        stop_after_shots: Option<Arc<AtomicBool>>,
    }

    struct FakeEncoder {
        out: String,
        frames: Arc<Mutex<Vec<(usize, u8)>>>,
        ended: Arc<Mutex<Vec<&'static str>>>,
    }

    impl FilmEncoder for FakeEncoder {
        fn frame(&mut self, rgb: &[u8]) -> Result<(), String> {
            self.frames.lock().unwrap().push((rgb.len(), rgb[0]));
            Ok(())
        }
        fn finish(self: Box<Self>) -> Result<(), String> {
            self.ended.lock().unwrap().push("finish");
            std::fs::write(&self.out, b"film").map_err(|e| e.to_string())
        }
        fn abandon(self: Box<Self>) {
            self.ended.lock().unwrap().push("abandon");
        }
    }

    impl FilmTools for Fake {
        fn shoot(&self, args: &[String], _stop: &AtomicBool) -> Result<(), String> {
            self.shots.lock().unwrap().push(args.to_vec());
            if self.shoot_fails {
                return Err("the browser did not start".into());
            }
            Ok(())
        }
        fn pixels(&self, png: &Path) -> Result<(u32, u32, Vec<u8>), String> {
            if png.ends_with("probe.png") {
                // A browser that cannot read Hark's file draws its own error page: white.
                let colour = if self.cannot_read { [255, 255, 255] } else { film::PROBE_RGB };
                return Ok((film::PROBE_W, film::PROBE_H, colour.repeat((film::PROBE_W * film::PROBE_H) as usize)));
            }
            if let Some(stop) = &self.stop_after_shots {
                stop.store(true, Ordering::SeqCst);
            }
            // sheet-<i>.png: the frames of sheet i, numbered from i * 36.
            let i: u32 = png.file_stem().unwrap().to_string_lossy().trim_start_matches("sheet-").parse().unwrap();
            let shots = self.shots.lock().unwrap();
            let size = shots.iter().find(|a| a.iter().any(|w| w.ends_with(&format!("sheet-{i}.png")))).unwrap().iter().find(|w| w.starts_with("--window-size=")).unwrap()["--window-size=".len()..].to_string();
            let (w, h) = size.split_once(',').unwrap();
            let (w, h): (u32, u32) = (w.parse().unwrap(), h.parse().unwrap());
            if self.wrong_size {
                return Ok((w * 2, h * 2, vec![0; (w * 2 * h * 2 * 3) as usize]));
            }
            let mut rgb = vec![0u8; (w * h * 3) as usize];
            for n in 0..(w / STAGE_W) * (h / STAGE_H) {
                let (left, top) = ((n % SHEET_COLS) * STAGE_W, (n / SHEET_COLS) * STAGE_H);
                rgb[((top * w + left) * 3) as usize] = (i * SHEET_COLS * SHEET_ROWS + n) as u8;
            }
            Ok((w, h, rgb))
        }
        fn encoder(&self, args: &[String]) -> Result<Box<dyn FilmEncoder>, String> {
            self.encoders.lock().unwrap().push(args.to_vec());
            Ok(Box::new(FakeEncoder { out: args.last().unwrap().clone(), frames: self.frames.clone(), ended: self.ended.clone() }))
        }
    }

    /// Two seconds of film: 48 frames, a full sheet and a part of one.
    const PAGE_2S: &str = "<!doctype html><html><head><script>alert(1)</script></head><body><section data-scene=\"A\" data-duration=\"1.5\"></section><section data-scene=\"B\" data-duration=\"0.5\"></section></body></html>";

    #[test]
    fn films_a_page_frame_by_frame_in_order() {
        let dir = tempfile::tempdir().unwrap();
        let (work, dest) = (dir.path().join("work"), dir.path().join("out.mp4"));
        std::fs::create_dir(&work).unwrap();
        let fake = Fake::default();
        let heard = Mutex::new(Vec::new());
        let plan = film(&fake, PAGE_2S, &work, &dest, 3, &AtomicBool::new(false), &|done, of| heard.lock().unwrap().push((done, of))).unwrap();
        assert_eq!(plan.frames, 48);

        // The browser opened Hark's probe and Hark's sheets, never the page as written; one launch a sheet.
        let mut shots = fake.shots.lock().unwrap();
        assert!(shots[0].last().unwrap().ends_with("/work/probe.html"));
        shots.remove(0);
        assert_eq!(shots.len(), 2);
        for args in shots.iter() {
            let url = args.last().unwrap();
            assert!(url.starts_with("file://") && url.contains("/work/sheet-") && url.ends_with(".html"), "{url}");
            assert!(args.iter().any(|a| a.starts_with("--user-data-dir=") && a.contains("/work/profile-")));
        }
        assert!(shots.iter().any(|a| a.contains(&"--window-size=5120,6480".to_string())));
        assert!(shots.iter().any(|a| a.contains(&"--window-size=5120,2160".to_string())));
        let page = std::fs::read_to_string(work.join("film.html")).unwrap();
        assert!(!page.contains("alert(1)") && page.contains("Content-Security-Policy"));
        let sheet = std::fs::read_to_string(work.join("sheet-1.html")).unwrap();
        assert!(sheet.contains("src=\"film.html#1500\"") && sheet.contains("src=\"film.html#1958\""));

        // Every frame reached the encoder whole, in the film's order.
        let frames = fake.frames.lock().unwrap();
        assert_eq!(frames.len(), 48);
        assert!(frames.iter().all(|(len, _)| *len == (STAGE_W * STAGE_H * 3) as usize));
        assert_eq!(frames.iter().map(|(_, n)| *n).collect::<Vec<_>>(), (0..48).collect::<Vec<u8>>());
        let enc = fake.encoders.lock().unwrap();
        assert!(enc[0].windows(2).any(|w| w[0] == "-framerate" && w[1] == "24"));
        assert!(enc[0].last().unwrap().ends_with("/work/film.mp4"));

        // The film is in its place only once whole, and the count went all the way.
        assert_eq!(std::fs::read(&dest).unwrap(), b"film");
        assert_eq!(*fake.ended.lock().unwrap(), vec!["finish"]);
        let heard = heard.lock().unwrap();
        assert_eq!(heard.first(), Some(&(0, 96)));
        assert_eq!(heard.last(), Some(&(96, 96)));
        assert!(heard.windows(2).all(|w| w[0].0 <= w[1].0 || w[1].0 < 48));
    }

    #[test]
    fn a_page_with_no_scenes_starts_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let fake = Fake::default();
        let got = film(&fake, "<p>words</p>", dir.path(), &dir.path().join("out.mp4"), 2, &AtomicBool::new(false), &|_, _| {});
        assert_eq!(got, Err(FilmError::Refused(Refusal::NoScenes)));
        assert!(fake.shots.lock().unwrap().is_empty() && fake.encoders.lock().unwrap().is_empty());
        assert!(std::fs::read_dir(dir.path()).unwrap().next().is_none());
    }

    #[test]
    fn stopped_before_it_starts_it_draws_nothing_and_leaves_no_film() {
        let dir = tempfile::tempdir().unwrap();
        let fake = Fake::default();
        let got = film(&fake, PAGE_2S, dir.path(), &dir.path().join("out.mp4"), 2, &AtomicBool::new(true), &|_, _| {});
        assert_eq!(got, Err(FilmError::Cancelled));
        assert!(fake.shots.lock().unwrap().is_empty() && fake.encoders.lock().unwrap().is_empty());
        assert!(!dir.path().join("out.mp4").exists());
    }

    #[test]
    fn stopped_while_encoding_it_ends_the_encoder_and_leaves_no_film() {
        let dir = tempfile::tempdir().unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let fake = Fake { stop_after_shots: Some(stop.clone()), ..Fake::default() };
        let got = film(&fake, PAGE_2S, dir.path(), &dir.path().join("out.mp4"), 2, &stop, &|_, _| {});
        assert_eq!(got, Err(FilmError::Cancelled));
        assert_eq!(*fake.ended.lock().unwrap(), vec!["abandon"]);
        assert!(!dir.path().join("out.mp4").exists());
    }

    #[test]
    fn a_browser_that_fails_is_said_and_no_encoder_starts() {
        let dir = tempfile::tempdir().unwrap();
        let fake = Fake { shoot_fails: true, ..Fake::default() };
        let got = film(&fake, PAGE_2S, dir.path(), &dir.path().join("out.mp4"), 1, &AtomicBool::new(false), &|_, _| {});
        assert_eq!(got, Err(FilmError::Failed("the browser did not start".into())));
        assert_eq!(fake.shots.lock().unwrap().len(), 1);
        assert!(fake.encoders.lock().unwrap().is_empty());
    }

    #[test]
    fn a_browser_that_cannot_read_harks_files_films_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let fake = Fake { cannot_read: true, ..Fake::default() };
        let got = film(&fake, PAGE_2S, dir.path(), &dir.path().join("out.mp4"), 2, &AtomicBool::new(false), &|_, _| {});
        assert!(matches!(got, Err(FilmError::Failed(ref e)) if e.contains("could not open")), "{got:?}");
        // The probe was the only thing it was asked to draw.
        assert_eq!(fake.shots.lock().unwrap().len(), 1);
        assert!(fake.encoders.lock().unwrap().is_empty());
    }

    #[test]
    fn a_picture_of_another_size_is_not_filmed() {
        let dir = tempfile::tempdir().unwrap();
        let fake = Fake { wrong_size: true, ..Fake::default() };
        let got = film(&fake, PAGE_2S, dir.path(), &dir.path().join("out.mp4"), 2, &AtomicBool::new(false), &|_, _| {});
        assert!(matches!(got, Err(FilmError::Failed(ref e)) if e.contains("another size")), "{got:?}");
        assert_eq!(*fake.ended.lock().unwrap(), vec!["abandon"]);
        assert!(!dir.path().join("out.mp4").exists());
    }
}
