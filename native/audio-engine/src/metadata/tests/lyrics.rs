use super::*;

#[test]
fn synced_lyrics_are_preferred_over_unsynced_lyrics() {
    let dict = HashMap::from([
        ("UNSYNCED LYRICS".to_string(), "plain".to_string()),
        ("SYNCED-LYRICS-ENG".to_string(), "timed".to_string()),
    ]);

    assert_eq!(extract_embedded_lyric(&dict).as_deref(), Some("timed"));
}

#[test]
fn empty_lyric_values_are_ignored() {
    let dict = HashMap::from([
        ("LYRICS".to_string(), String::new()),
        ("COMMENT".to_string(), "not lyrics".to_string()),
    ]);

    assert_eq!(extract_embedded_lyric(&dict), None);
}

#[test]
fn dedicated_ttml_is_separate_from_legacy_lyrics() {
    let dict: HashMap<_, _> = [
        ("lyrics-eng", "legacy"),
        ("TtmlLyric-zho", "localized"),
        ("TTMLLYRIC", "primary"),
        ("TTMLLYRIC-ENG", "  "),
        ("TTMLLYRICS", "unrelated"),
    ]
    .map(|(k, v)| (k.to_owned(), v.to_owned()))
    .into();
    assert_eq!(extract_embedded_ttml(&dict), ["primary", "localized"]);
    assert_eq!(extract_embedded_lyric(&dict).as_deref(), Some("legacy"));
}
