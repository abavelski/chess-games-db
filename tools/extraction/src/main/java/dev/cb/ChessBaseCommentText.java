package dev.cb;

import java.nio.charset.Charset;
import java.util.regex.Pattern;

/** Decode ChessBase font characters in prose without changing the PGN move tree. */
final class ChessBaseCommentText {
    private static final String FILE = "[a-hавсенһ]";
    private static final String RANK = "[1-8З]";
    private static final String SQUARE = FILE + RANK;
    private static final String FIGURINES = "♔♕♘♗♖♙";
    private static final Pattern LEADING_PERIOD = Pattern.compile("\\A(?:\\s*\\.\\h*\\R)*\\s*\\.(?:\\s+|\\z)");
    private static final Pattern PIECE_MOVE = Pattern.compile(
            "\\h*(?:(?<from>" + FILE + "?" + RANK + "?)(?:\\h*(?<separator>[:xх-])\\h*)?)"
                    + "(?<to>" + SQUARE + ")(?<mate>[xх](?=\\h*(?:[.!?,;)]|\\z)))?(?![\\p{L}\\p{N}])");
    private static final Pattern MOVE_NUMBER = Pattern.compile(
            "(?<![\\p{L}\\p{N}.])(\\d+)(?:\\h*\\.){3,4}\\h*(?=["
                    + FIGURINES + "]|" + SQUARE + "(?![\\p{L}\\p{N}]))");
    private static final Pattern NUMBERED_PAWN_MOVE = Pattern.compile(
            "(?<![\\p{L}\\p{N}.])(\\d+\\.{1,3}\\h*)(" + SQUARE + ")(?![\\p{L}\\p{N}])");

    private final Pattern notation;
    private final String legacy;

    ChessBaseCommentText(Charset charset) {
        // ChessBase's figurine font assigns A2–A7 to king, queen, knight, bishop, rook, pawn.
        // These same bytes can be letters in another code page, so require chess-move context.
        legacy = new String(new byte[] {(byte) 0xa2, (byte) 0xa3, (byte) 0xa4,
                (byte) 0xa5, (byte) 0xa6, (byte) 0xa7}, charset);
        if (legacy.length() != FIGURINES.length() || legacy.indexOf('\uFFFD') >= 0) {
            notation = null;
            return;
        }
        String glyph = "[" + Pattern.quote(legacy) + "]";
        notation = Pattern.compile("(?<![\\p{L}\\p{N}])(?<piece>" + glyph + ")" + PIECE_MOVE
                + "|(?<![\\p{L}\\p{N}])(?<promotion>" + FILE + "[18])\\h*=?\\h*(?<promoted>" + glyph
                + ")(?![\\p{L}\\p{N}])");
    }

    String clean(String text) {
        text = LEADING_PERIOD.matcher(text).replaceFirst("");
        if (notation != null) {
            text = notation.matcher(text).replaceAll(match -> {
                if (match.group("promotion") != null) {
                    return latin(match.group("promotion")) + "=" + figurine(match.group("promoted"));
                }
                String separator = match.group("separator");
                return figurine(match.group("piece")) + latin(match.group("from"))
                        + (separator == null ? "" : separator.equals("-") ? "-" : "x")
                        + latin(match.group("to")) + (match.group("mate") == null ? "" : "#");
            });
        }
        text = MOVE_NUMBER.matcher(text).replaceAll("$1...");
        return NUMBERED_PAWN_MOVE.matcher(text).replaceAll(match -> match.group(1) + latin(match.group(2)));
    }

    private char figurine(String value) {
        return FIGURINES.charAt(legacy.indexOf(value));
    }

    private static String latin(String square) {
        return square.replace('а', 'a').replace('в', 'b').replace('с', 'c').replace('е', 'e')
                .replace('н', 'h').replace('һ', 'h').replace('З', '3');
    }
}
