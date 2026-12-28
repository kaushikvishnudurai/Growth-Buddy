package com.growthbuddy.user;

import com.growthbuddy.common.ApiException;
import com.growthbuddy.common.CurrentUser;
import com.growthbuddy.common.RateLimiter;
import java.time.Instant;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** POST /api/feedback: a note to whoever runs the app. Read in the Operator box ({@link OperatorStats}). */
@RestController
public class FeedbackController {

    static final int MAX = 1000;

    private final JdbcTemplate jdbc;
    private final RateLimiter limiter;

    public FeedbackController(JdbcTemplate jdbc, RateLimiter limiter) {
        this.jdbc = jdbc;
        this.limiter = limiter;
    }

    record Note(String text, String screen, String build) {}

    @PostMapping("/api/feedback")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void add(@RequestBody Note note) {
        String text = note.text() == null ? "" : note.text().strip();
        if (text.isEmpty()) throw ApiException.badRequest("Write a few words first.");
        if (text.length() > MAX) throw ApiException.badRequest("Keep it under " + MAX + " characters.");
        UUID me = CurrentUser.id();
        if (!limiter.allow("feedback:" + me, 10, 60 * 60_000L)) {
            throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "That is a lot of feedback. Try again in an hour.");
        }
        jdbc.update("INSERT INTO feedback (id, user_id, screen, build, body, created_at) VALUES (?,?,?,?,?,?)",
                UUID.randomUUID().toString(), me.toString(), clip(note.screen(), 40), clip(note.build(), 12), text,
                java.sql.Timestamp.from(Instant.now()));
    }

    private static String clip(String s, int max) {
        return s == null ? null : s.length() > max ? s.substring(0, max) : s;
    }
}
