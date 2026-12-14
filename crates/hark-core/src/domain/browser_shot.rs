//! The picture of a page the browser panel shows, before it rides with
//! a chat message. The bytes come from the system's webview, which drew
//! a page Hark does not own: they are checked as a picture of a sane
//! size and nothing more is read from them.

/// The most a picture may weigh: a chat message carries it whole.
pub const MAX_BYTES: usize = 6 * 1024 * 1024;
/// The longest side a picture may have, in pixels.
pub const MAX_SIDE: u32 = 8192;

/// A png's width and height, read from its header; why it is refused
/// when it is not a png, has no size, or is larger than a message takes.
pub fn check(png: &[u8]) -> Result<(u32, u32), String> {
    const SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
    if png.len() < 24 || png[..8] != SIGNATURE || &png[12..16] != b"IHDR" {
        return Err("a imagem da página não é um png".into());
    }
    if png.len() > MAX_BYTES {
        return Err(format!("a imagem da página passa de {} MB", MAX_BYTES / (1024 * 1024)));
    }
    let side = |at: usize| u32::from_be_bytes([png[at], png[at + 1], png[at + 2], png[at + 3]]);
    let (width, height) = (side(16), side(20));
    if width == 0 || height == 0 || width > MAX_SIDE || height > MAX_SIDE {
        return Err(format!("a imagem da página tem um tamanho que não serve: {width}×{height}"));
    }
    Ok((width, height))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A png's first bytes: the signature and an IHDR saying its size.
    fn header(width: u32, height: u32) -> Vec<u8> {
        let mut out = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
        out.extend_from_slice(&13u32.to_be_bytes());
        out.extend_from_slice(b"IHDR");
        out.extend_from_slice(&width.to_be_bytes());
        out.extend_from_slice(&height.to_be_bytes());
        out.extend_from_slice(&[8, 6, 0, 0, 0]);
        out.extend_from_slice(&[0, 0, 0, 0]);
        out
    }

    #[test]
    fn a_png_of_a_sane_size_is_taken_with_its_size() {
        assert_eq!(check(&header(1280, 720)), Ok((1280, 720)));
        assert_eq!(check(&header(MAX_SIDE, 1)), Ok((MAX_SIDE, 1)));
    }

    #[test]
    fn what_is_not_a_png_is_refused() {
        assert!(check(b"").is_err());
        assert!(check(b"<html>not a picture</html>").is_err());
        assert!(check(&[0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]).is_err(), "a jpeg is not what the webview hands over");
        // The signature alone, cut before the size.
        assert!(check(&header(10, 10)[..20]).is_err());
        // The first chunk must be the header chunk.
        let mut other = header(10, 10);
        other[12..16].copy_from_slice(b"tEXt");
        assert!(check(&other).is_err());
    }

    #[test]
    fn a_picture_with_no_size_or_too_large_is_refused() {
        assert!(check(&header(0, 720)).is_err());
        assert!(check(&header(1280, 0)).is_err());
        assert!(check(&header(MAX_SIDE + 1, 10)).is_err());
        assert!(check(&header(10, u32::MAX)).is_err());
        let mut heavy = header(100, 100);
        heavy.resize(MAX_BYTES + 1, 0);
        assert!(check(&heavy).unwrap_err().contains("MB"), "says it is too heavy");
        heavy.truncate(MAX_BYTES);
        assert!(check(&heavy).is_ok());
    }
}
