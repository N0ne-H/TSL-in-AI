//! Pure platform-independent text, URL, process, and window-geometry helpers
//! for the TSL-in-AI desktop app.

const EXCLUDED_PROCESS_NAMES: &[&str] = &[
    "windowsterminal.exe",
    "cmd.exe",
    "powershell.exe",
    "pwsh.exe",
    "conhost.exe",
    "mintty.exe",
    "wezterm-gui.exe",
    "alacritty.exe",
    "kitty.exe",
    "explorer.exe",
    "taskmgr.exe",
    "tsl-in-ai-desktop.exe",
    "tsl-in-ai.exe",
];

fn is_dash_char(ch: char) -> bool {
    matches!(
        ch,
        '-' | '\u{2010}' | '\u{2011}' | '\u{2012}' | '\u{2013}' | '\u{2014}' | '\u{2015}' | '\u{2212}'
    )
}

/// Cleans text copied from PDFs or desktop apps: normalizes hyphenated line breaks,
/// turns embedded newlines into single spaces, collapses repeated whitespace, and trims.
pub fn clean_selected_text(raw: &str) -> String {
    if raw.is_empty() {
        return String::new();
    }

    let chars: Vec<char> = raw.chars().collect();
    let mut normalized = String::with_capacity(raw.len());
    let mut i = 0;

    while i < chars.len() {
        let ch = chars[i];
        if ch.is_ascii_alphanumeric() && i + 1 < chars.len() && is_dash_char(chars[i + 1]) {
            let mut j = i + 2;
            let mut saw_newline = false;
            while j < chars.len() && chars[j].is_whitespace() {
                if chars[j] == '\r' || chars[j] == '\n' {
                    saw_newline = true;
                }
                j += 1;
            }
            if saw_newline && j < chars.len() && chars[j].is_ascii_alphanumeric() {
                normalized.push(ch);
                normalized.push('-');
                normalized.push(chars[j]);
                i = j + 1;
                continue;
            }
        }

        if ch == '\r' || ch == '\n' {
            normalized.push(' ');
        } else {
            normalized.push(ch);
        }
        i += 1;
    }

    let mut collapsed = String::with_capacity(normalized.len());
    let mut prev_space = true;
    for ch in normalized.chars() {
        if ch.is_whitespace() {
            if !prev_space {
                collapsed.push(' ');
                prev_space = true;
            }
        } else {
            collapsed.push(ch);
            prev_space = false;
        }
    }

    collapsed.trim().to_string()
}

/// Joins OCR lines into clean text.
/// Removes trailing line-wrap hyphens before lowercase letters (`trans-` + `former` -> `transformer`),
/// while preserving compound/capitalized hyphens (`Chain-of-` + `Thought` -> `Chain-of-Thought`).
pub fn join_ocr_lines(lines: &[String]) -> String {
    let mut out = String::new();

    for raw_line in lines {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }

        if out.is_empty() {
            out.push_str(line);
            continue;
        }

        let last_char = out.chars().last();
        let first_char = line.chars().next();

        if let (Some(lc), Some(fc)) = (last_char, first_char) {
            if is_dash_char(lc) {
                let before_dash = out[..out.len() - lc.len_utf8()].chars().last();
                let is_alpha_wrap = before_dash.is_some_and(|c| c.is_ascii_alphabetic());
                if is_alpha_wrap && fc.is_ascii_lowercase() {
                    // Check if previous segment already contains a hyphen (e.g. "Chain-of-"),
                    // or keep single word split removed ("trans-" + "former" -> "transformer").
                    let tail_token = out[..out.len() - lc.len_utf8()]
                        .split_whitespace()
                        .last()
                        .unwrap_or("");
                    if !tail_token.contains('-') && !tail_token.chars().any(is_dash_char) {
                        out.pop();
                        out.push_str(line);
                        continue;
                    }
                    out.pop();
                    out.push('-');
                    out.push_str(line);
                    continue;
                }
                if is_alpha_wrap && fc.is_ascii_uppercase() {
                    out.pop();
                    out.push('-');
                    out.push_str(line);
                    continue;
                }
            }
        }

        out.push(' ');
        out.push_str(line);
    }

    clean_selected_text(&out)
}

/// Checks whether a Windows executable name or path belongs to a process
/// where automatic `Ctrl+C` selection capture should be skipped.
pub fn is_excluded_process(exe_name: &str) -> bool {
    let basename = exe_name
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(exe_name)
        .trim()
        .to_ascii_lowercase();
    EXCLUDED_PROCESS_NAMES.contains(&basename.as_str())
}

/// Returns true when the URL points to a loopback address (`localhost`, `127.x.x.x`, `::1`, `0.0.0.0`)
/// so requests bypass system HTTP proxies such as v2rayN or Clash.
pub fn is_loopback_url(url: &str) -> bool {
    let trimmed = url.trim();
    let after_scheme = match trimmed.split_once("://") {
        Some((_, rest)) => rest,
        None => return false,
    };

    let authority = after_scheme
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("")
        .trim();
    if authority.is_empty() {
        return false;
    }

    // Strip optional userinfo (`user:pass@host`)
    let host_port = authority
        .rsplit('@')
        .next()
        .unwrap_or(authority)
        .trim();

    let host = if let Some(rest) = host_port.strip_prefix('[') {
        match rest.split_once(']') {
            Some((ipv6, _)) => ipv6,
            None => return false,
        }
    } else {
        host_port.split(':').next().unwrap_or("")
    };

    let lower = host.to_ascii_lowercase();
    if lower == "localhost"
        || lower.ends_with(".localhost")
        || lower == "::1"
        || lower == "0:0:0:0:0:0:0:1"
        || lower == "0.0.0.0"
    {
        return true;
    }

    let octets: Vec<&str> = lower.split('.').collect();
    if octets.len() == 4
        && octets[0] == "127"
        && octets.iter().all(|o| o.parse::<u8>().is_ok())
    {
        return true;
    }

    false
}

/// Rewrites `http://localhost` (or `https://localhost`) hostnames to `127.0.0.1` while preserving
/// scheme, optional userinfo, port, path, query, and fragment. Avoids Windows IPv6 `::1` fallback
/// latency (~800-1000ms) when connecting to IPv4-only local services such as Ollama.
pub fn normalize_loopback_url(url: &str) -> String {
    let trimmed = url.trim();
    let Some((scheme, rest)) = trimmed.split_once("://") else {
        return trimmed.to_string();
    };
    if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
        return trimmed.to_string();
    }

    let split_idx = rest
        .find(['/', '?', '#'])
        .unwrap_or(rest.len());
    let (authority, tail) = rest.split_at(split_idx);

    let (userinfo, host_port) = match authority.rsplit_once('@') {
        Some((user, hp)) => (Some(user), hp),
        None => (None, authority),
    };

    let (host, port_suffix) = if host_port.starts_with('[') {
        return trimmed.to_string();
    } else {
        match host_port.split_once(':') {
            Some((h, port)) => (h, Some(port)),
            None => (host_port, None),
        }
    };

    if !host.eq_ignore_ascii_case("localhost") {
        return trimmed.to_string();
    }

    let mut out = String::with_capacity(trimmed.len() + 2);
    out.push_str(scheme);
    out.push_str("://");
    if let Some(user) = userinfo {
        out.push_str(user);
        out.push('@');
    }
    out.push_str("127.0.0.1");
    if let Some(port) = port_suffix {
        out.push(':');
        out.push_str(port);
    }
    out.push_str(tail);
    out
}

/// Computes a window top-left position near `(anchor_x, anchor_y)` clamped strictly
/// inside the given monitor work area with an 8px margin.
#[allow(clippy::too_many_arguments)]
pub fn clamp_window_position(
    anchor_x: i32,
    anchor_y: i32,
    width: i32,
    height: i32,
    work_left: i32,
    work_top: i32,
    work_right: i32,
    work_bottom: i32,
    offset_x: i32,
    offset_y: i32,
) -> (i32, i32) {
    const MARGIN: i32 = 8;

    let min_x = work_left + MARGIN;
    let min_y = work_top + MARGIN;
    let max_x = (work_right - MARGIN - width).max(min_x);
    let max_y = (work_bottom - MARGIN - height).max(min_y);

    let mut x = anchor_x + offset_x;
    if x + width + MARGIN > work_right {
        x = anchor_x - offset_x - width;
    }

    let mut y = anchor_y + offset_y;
    if y + height + MARGIN > work_bottom {
        y = anchor_y - offset_y - height;
    }

    (x.clamp(min_x, max_x), y.clamp(min_y, max_y))
}

/// Converts normalized `[0.0..=1.0]` crop coordinates into clamped pixel bounds `(x, y, w, h)`.
/// Returns `None` if the resulting crop is smaller than 4×4 pixels or coordinates are invalid.
pub fn normalize_crop_rect(
    x_ratio: f64,
    y_ratio: f64,
    w_ratio: f64,
    h_ratio: f64,
    img_w: u32,
    img_h: u32,
) -> Option<(u32, u32, u32, u32)> {
    if img_w < 4 || img_h < 4 {
        return None;
    }
    if !x_ratio.is_finite()
        || !y_ratio.is_finite()
        || !w_ratio.is_finite()
        || !h_ratio.is_finite()
    {
        return None;
    }
    if w_ratio <= 0.0 || h_ratio <= 0.0 {
        return None;
    }

    let x0 = x_ratio.clamp(0.0, 1.0);
    let y0 = y_ratio.clamp(0.0, 1.0);
    let x1 = (x_ratio + w_ratio).clamp(0.0, 1.0);
    let y1 = (y_ratio + h_ratio).clamp(0.0, 1.0);

    if x1 <= x0 || y1 <= y0 {
        return None;
    }

    let px = (x0 * img_w as f64).floor() as u32;
    let py = (y0 * img_h as f64).floor() as u32;
    let px_end = (x1 * img_w as f64).ceil().min(img_w as f64) as u32;
    let py_end = (y1 * img_h as f64).ceil().min(img_h as f64) as u32;

    let pw = px_end.saturating_sub(px);
    let ph = py_end.saturating_sub(py);

    if pw < 4 || ph < 4 {
        return None;
    }

    Some((px, py, pw, ph))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleans_pdf_selected_text_and_rejoins_hyphen_breaks() {
        assert_eq!(
            clean_selected_text("Chain-of-\r\nThought   reasoning\nin LLMs"),
            "Chain-of-Thought reasoning in LLMs"
        );
        assert_eq!(
            clean_selected_text("  self\u{2010}\nattention\tmechanism  "),
            "self-attention mechanism"
        );
        assert_eq!(clean_selected_text(""), "");
        assert_eq!(clean_selected_text("   \r\n  "), "");
    }

    #[test]
    fn joins_ocr_lines_with_hyphen_awareness() {
        let lines = vec![
            "We propose a trans-".to_string(),
            "former model with Chain-of-".to_string(),
            "Thought prompting.".to_string(),
        ];
        assert_eq!(
            join_ocr_lines(&lines),
            "We propose a transformer model with Chain-of-Thought prompting."
        );

        let lines_with_blanks = vec![
            "   ".to_string(),
            "FlashAttention".to_string(),
            "".to_string(),
            "reduces HBM reads.".to_string(),
        ];
        assert_eq!(
            join_ocr_lines(&lines_with_blanks),
            "FlashAttention reduces HBM reads."
        );

        let compound_lower = vec!["self-super-".to_string(), "vised learning".to_string()];
        assert_eq!(join_ocr_lines(&compound_lower), "self-super-vised learning");
    }

    #[test]
    fn excludes_terminals_explorer_and_self_case_insensitively() {
        assert!(is_excluded_process("WindowsTerminal.exe"));
        assert!(is_excluded_process(r"C:\Windows\System32\cmd.exe"));
        assert!(is_excluded_process("PWSH.EXE"));
        assert!(is_excluded_process("explorer.exe"));
        assert!(is_excluded_process("TSL-in-AI-Desktop.exe"));
        assert!(!is_excluded_process("chrome.exe"));
        assert!(!is_excluded_process("msedge.exe"));
        assert!(!is_excluded_process("Acrobat.exe"));
        assert!(!is_excluded_process("WINWORD.EXE"));
        assert!(!is_excluded_process("zotero.exe"));
    }

    #[test]
    fn detects_loopback_urls_safely() {
        assert!(is_loopback_url("http://localhost:11434/v1/chat/completions"));
        assert!(is_loopback_url("http://LOCALHOST/v1/models"));
        assert!(is_loopback_url("http://127.0.0.1:11434/v1"));
        assert!(is_loopback_url("http://127.0.0.2:8080/api"));
        assert!(is_loopback_url("http://[::1]:11434/v1"));
        assert!(is_loopback_url("http://api.localhost:11434/v1"));
        assert!(is_loopback_url("http://user:pass@127.0.0.1:11434/v1"));
        assert!(!is_loopback_url("https://api.deepseek.com/v1"));
        assert!(!is_loopback_url("https://localhost.example.com/v1"));
        assert!(!is_loopback_url("not-a-url"));
        assert!(!is_loopback_url("http://[::1"));
    }

    #[test]
    fn normalizes_localhost_urls_to_ipv4_loopback() {
        assert_eq!(
            normalize_loopback_url("http://localhost:11434/v1/chat/completions"),
            "http://127.0.0.1:11434/v1/chat/completions"
        );
        assert_eq!(
            normalize_loopback_url("  HTTP://LOCALHOST:11434/v1?foo=bar#baz  "),
            "HTTP://127.0.0.1:11434/v1?foo=bar#baz"
        );
        assert_eq!(
            normalize_loopback_url("http://localhost/v1/models"),
            "http://127.0.0.1/v1/models"
        );
        assert_eq!(
            normalize_loopback_url("http://user:pass@localhost:11434/v1"),
            "http://user:pass@127.0.0.1:11434/v1"
        );
        assert_eq!(
            normalize_loopback_url("http://127.0.0.1:11434/v1"),
            "http://127.0.0.1:11434/v1"
        );
        assert_eq!(
            normalize_loopback_url("https://localhost.example.com/v1"),
            "https://localhost.example.com/v1"
        );
        assert_eq!(
            normalize_loopback_url("https://api.deepseek.com/v1"),
            "https://api.deepseek.com/v1"
        );
        assert_eq!(
            normalize_loopback_url("http://[::1]:11434/v1"),
            "http://[::1]:11434/v1"
        );
        assert_eq!(normalize_loopback_url("not-a-url"), "not-a-url");
    }

    #[test]
    fn clamps_window_position_within_work_area() {
        // Normal placement below-right
        assert_eq!(
            clamp_window_position(200, 200, 400, 300, 0, 0, 1920, 1080, 12, 16),
            (212, 216)
        );
        // Right/bottom overflow flips to left/above
        assert_eq!(
            clamp_window_position(1800, 980, 400, 300, 0, 0, 1920, 1080, 12, 16),
            (1388, 664)
        );
        // Secondary monitor with negative coordinates
        assert_eq!(
            clamp_window_position(-1915, 10, 400, 300, -1920, 0, 0, 1080, 12, 16),
            (-1903, 26)
        );
        // Window larger than work area stays anchored at min margin
        assert_eq!(
            clamp_window_position(50, 50, 1000, 800, 0, 0, 800, 600, 10, 10),
            (8, 8)
        );
    }

    #[test]
    fn normalizes_crop_rect_and_rejects_tiny_or_invalid() {
        assert_eq!(
            normalize_crop_rect(0.25, 0.5, 0.5, 0.25, 1000, 800),
            Some((250, 400, 500, 200))
        );
        // Clamps overflow to edges
        assert_eq!(
            normalize_crop_rect(-0.1, 0.9, 0.3, 0.5, 1000, 800),
            Some((0, 720, 200, 80))
        );
        // Rejects too small / NaN / zero
        assert_eq!(normalize_crop_rect(0.1, 0.1, 0.001, 0.2, 1000, 800), None);
        assert_eq!(normalize_crop_rect(f64::NAN, 0.1, 0.2, 0.2, 1000, 800), None);
        assert_eq!(normalize_crop_rect(0.1, 0.1, 0.0, 0.2, 1000, 800), None);
        assert_eq!(normalize_crop_rect(0.0, 0.0, 1.0, 1.0, 3, 100), None);
    }
}
