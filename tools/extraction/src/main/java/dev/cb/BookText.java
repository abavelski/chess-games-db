package dev.cb;

import se.yarin.chess.GameModel;
import se.yarin.morphy.Database;
import se.yarin.morphy.Game;
import se.yarin.morphy.games.annotations.ImmutableTextAfterMoveAnnotation;
import se.yarin.morphy.games.annotations.ImmutableTextBeforeMoveAnnotation;
import se.yarin.morphy.games.annotations.TextAfterMoveAnnotation;
import se.yarin.morphy.games.annotations.TextBeforeMoveAnnotation;
import se.yarin.util.ByteBufferUtil;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.Charset;

/** Legacy text decoding extracted from BookExtract. */
final class BookText {
    private final Charset charset;
    private final ChessBaseCommentText comments;

    BookText(Charset charset) {
        this.charset = charset;
        this.comments = new ChessBaseCommentText(charset);
    }

    void decodeGameText(Database database, Game game, GameModel model) {
        model.header().setWhite(playerName(database.playerIndex().getRaw(game.whitePlayerId())));
        model.header().setBlack(playerName(database.playerIndex().getRaw(game.blackPlayerId())));
        ByteBuffer tournament = ByteBuffer.wrap(database.tournamentIndex().getRaw(game.tournamentId()));
        model.header().setEvent(readText(tournament, 40));
        model.header().setEventSite(readText(tournament, 30));
        model.header().setAnnotator(readText(ByteBuffer.wrap(
                database.annotatorIndex().getRaw(game.annotatorId())), 45));
        ByteBuffer source = ByteBuffer.wrap(database.sourceIndex().getRaw(game.sourceId()));
        model.header().setSourceTitle(readText(source, 25));
        model.header().setSource(readText(source, 16));
        if (game.getAnnotationOffset() == 0) return;

        ByteBuffer raw = game.getAnnotationsBlob().duplicate().order(ByteOrder.BIG_ENDIAN);
        raw.position(7);
        int count = ByteBufferUtil.getUnsigned24BitB(raw) - 1;
        raw.getInt(); // Total blob size.
        var nodes = model.moves().getAllNodes();
        int[] annotationIndexes = new int[nodes.size()];
        for (int i = 0; i < count; i++) {
            int nodeIndex = ByteBufferUtil.getSigned24BitB(raw) + 1;
            int type = Byte.toUnsignedInt(raw.get());
            int length = raw.getShort() - 6;
            if (length < 0 || length > raw.remaining()) {
                throw new IllegalArgumentException("Invalid annotation length " + length);
            }
            int end = raw.position() + length;
            if (nodeIndex >= 0 && nodeIndex < nodes.size()) {
                var annotations = nodes.get(nodeIndex).getAnnotations();
                int index = annotationIndexes[nodeIndex]++;
                var original = annotations.get(index);
                if (type == 0x02 && original instanceof TextAfterMoveAnnotation text) {
                    raw.position(raw.position() + 2); // Unknown byte and language ID.
                    annotations.set(index, ImmutableTextAfterMoveAnnotation.builder().from(text)
                            .text(comments.clean(readText(raw, length - 2))).build());
                } else if (type == 0x82 && original instanceof TextBeforeMoveAnnotation text) {
                    raw.position(raw.position() + 2);
                    annotations.set(index, ImmutableTextBeforeMoveAnnotation.builder().from(text)
                            .text(comments.clean(readText(raw, length - 2))).build());
                }
            }
            raw.position(end);
        }
    }

    private String playerName(byte[] bytes) {
        ByteBuffer raw = ByteBuffer.wrap(bytes);
        String last = readText(raw, 30);
        String first = readText(raw, 20);
        return first.isEmpty() ? last : last + ", " + first;
    }

    private String readText(ByteBuffer raw, int length) {
        if (length < 0 || length > raw.remaining()) {
            throw new IllegalArgumentException("Invalid text length " + length);
        }
        byte[] bytes = new byte[length];
        raw.get(bytes);
        int end = 0;
        while (end < bytes.length && bytes[end] != 0) end++;
        return new String(bytes, 0, end, charset);
    }

}
