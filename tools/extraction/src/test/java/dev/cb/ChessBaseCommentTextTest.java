package dev.cb;

import org.junit.jupiter.api.Test;

import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertEquals;

class ChessBaseCommentTextTest {
    @Test
    void cleansTheSourceExampleWithoutChangingRussianProse() {
        var cleaner = new ChessBaseCommentText(Charset.forName("windows-1251"));
        assertEquals("В данной позиции. Теперь угрожает 9...g5, 10...♗xc3, 11...♖xe2.",
                cleaner.clean(".\r\nВ данной позиции. Теперь угрожает 9. . .g5, 10...Ґ : с3, 11....¦ : е2."));
        assertEquals("Ґрунт, Ўладзімір, Јован. ... Только 5. e4.",
                cleaner.clean("Ґрунт, Ўладзімір, Јован. ... Только 5. е4."));
        assertEquals("8. ♖axb1, ♔c3, ♘ec5, c8=♕, ♖b6xb2.",
                cleaner.clean(". 8. ¦а : b1, ўсЗ, ¤ес5, с8Ј, ¦b6 : b2."));
        assertEquals("46. g5 и 47. ♖g8#.",
                cleaner.clean(".\r\n. 46. g5 и 47. ¦g8x."));
    }

    @Test
    void handlesWesternCodePageAndLeavesAnOpeningEllipsis() {
        var cleaner = new ChessBaseCommentText(Charset.forName("windows-1252"));
        assertEquals("... attack with ♔e4, ♕h3, ♘f3, ♗c3, ♖e2 and ♙h5.",
                cleaner.clean("... attack with ¢e4, £h3, ¤f3, ¥c3, ¦e2 and §h5."));
        assertEquals("… already Unicode ♖e2.",
                new ChessBaseCommentText(StandardCharsets.UTF_8).clean(". … already Unicode ♖e2."));
    }
}
