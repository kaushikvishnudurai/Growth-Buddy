package com.growthbuddy.user;

import com.growthbuddy.reminder.ReminderPunctuality;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * Is anyone staying? Counts only, worked out on request from rows the app already
 * keeps (no event log, no SDK, nothing leaves the server): how many accounts
 * signed up, how many logged something on their first day, how many were still
 * around 1, 7 and 30 days in. Plus {@link ReminderPunctuality} and the latest feedback.
 *
 * <p>"Still around at day N" means any row or session use N days or more after
 * signing up, so it reads a little higher than a strict day-N figure. Verified accounts
 * only, without the operators' own ({@link AdminAccess}).
 *
 * ponytail: a GROUP BY over each table per request, fine to tens of thousands of
 * rows; a nightly summary table past that.
 */
@Service
public class OperatorStats {

    /** Tables a person writes to, each with user_id and created_at. */
    static final List<String> ACTIVITY = List.of("tasks", "habit_checkins", "money_transactions", "water_entries",
            "food_entries", "calendar_reminders", "notes");

    /** {@code of}: accounts old enough to be counted; {@code n}: how many of them made it. */
    public record Share(int n, int of) {}

    public record Feedback(String at, String email, String screen, String build, String text) {}

    public record Stats(int accounts, int newThisWeek, int activeThisWeek, Share firstDay, Share day1, Share day7,
                        Share day30, ReminderPunctuality.Report reminders, List<Feedback> feedback) {}

    /** One account: when it joined, its first and its last sign of life. */
    record Life(Instant joined, Instant first, Instant last) {}

    private final JdbcTemplate jdbc;
    private final ReminderPunctuality punctuality;

    public OperatorStats(JdbcTemplate jdbc, ReminderPunctuality punctuality) {
        this.jdbc = jdbc;
        this.punctuality = punctuality;
    }

    public Stats read(Instant now) {
        Map<String, Instant> joined = new HashMap<>();
        jdbc.query("SELECT id, email, created_at FROM users WHERE email_verified = 1", rs -> {
            if (!AdminAccess.isAdmin(rs.getString(2)) && rs.getTimestamp(3) != null) {
                joined.put(rs.getString(1), rs.getTimestamp(3).toInstant());
            }
        });
        Map<String, Instant> first = new HashMap<>();
        Map<String, Instant> last = new HashMap<>();
        for (String table : ACTIVITY) {
            jdbc.query("SELECT user_id, MIN(created_at), MAX(created_at) FROM " + table + " GROUP BY user_id", rs -> {
                keep(first, rs.getString(1), rs.getTimestamp(2), true);
                keep(last, rs.getString(1), rs.getTimestamp(3), false);
            });
        }
        jdbc.query("SELECT user_id, MAX(last_used_at) FROM sessions GROUP BY user_id",
                rs -> { keep(last, rs.getString(1), rs.getTimestamp(2), false); });
        List<Life> lives = joined.entrySet().stream()
                .map(e -> new Life(e.getValue(), first.get(e.getKey()), last.get(e.getKey()))).toList();
        return new Stats(lives.size(), since(lives, now, true), since(lives, now, false), firstDay(lives, now),
                stayed(lives, now, 1), stayed(lives, now, 7), stayed(lives, now, 30), punctuality.report(now),
                feedback());
    }

    private static void keep(Map<String, Instant> m, String id, Timestamp t, boolean earliest) {
        if (t != null) m.merge(id, t.toInstant(), (a, b) -> a.isBefore(b) == earliest ? a : b);
    }

    private static int since(List<Life> lives, Instant now, boolean joined) {
        Instant from = now.minus(Duration.ofDays(7));
        return (int) lives.stream().map(l -> joined ? l.joined() : l.last())
                .filter(t -> t != null && t.isAfter(from)).count();
    }

    /** Logged something within a day of joining, of those who have had that day. */
    static Share firstDay(List<Life> lives, Instant now) {
        List<Life> old = olderThan(lives, now, 1);
        return new Share((int) old.stream().filter(l -> l.first() != null
                && l.first().isBefore(l.joined().plus(Duration.ofDays(1)))).count(), old.size());
    }

    /** Seen {@code days} or more after joining, of those who joined at least one day before that. */
    static Share stayed(List<Life> lives, Instant now, int days) {
        // The extra day is the chance to come back: someone who joined exactly N days ago has had none.
        List<Life> old = olderThan(lives, now, days + 1);
        return new Share((int) old.stream().filter(l -> l.last() != null
                && !l.last().isBefore(l.joined().plus(Duration.ofDays(days)))).count(), old.size());
    }

    private static List<Life> olderThan(List<Life> lives, Instant now, int days) {
        return lives.stream().filter(l -> l.joined().isBefore(now.minus(Duration.ofDays(days)))).toList();
    }

    private List<Feedback> feedback() {
        return jdbc.query("SELECT f.created_at, u.email, f.screen, f.build, f.body FROM feedback f"
                + " JOIN users u ON u.id = f.user_id ORDER BY f.created_at DESC LIMIT 20",
                (rs, i) -> new Feedback(rs.getTimestamp(1).toInstant().toString(), rs.getString(2), rs.getString(3),
                        rs.getString(4), rs.getString(5)));
    }

    /** The weekly email's body, and the shape the Operator box shows. */
    static String asText(Stats s) {
        ReminderPunctuality.Report r = s.reminders();
        StringBuilder b = new StringBuilder();
        b.append("Accounts: ").append(s.accounts()).append(" (").append(s.newThisWeek()).append(" new this week)\n");
        b.append("Active this week: ").append(s.activeThisWeek()).append('\n');
        b.append("Logged something on day one: ").append(share(s.firstDay())).append('\n');
        b.append("Back after 1 day: ").append(share(s.day1())).append('\n');
        b.append("Back after 7 days: ").append(share(s.day7())).append('\n');
        b.append("Back after 30 days: ").append(share(s.day30())).append("\n\n");
        b.append("Reminders, last ").append(r.days()).append(" days: ").append(r.onTime()).append(" on time, ")
                .append(r.late()).append(" late, ").append(r.missed()).append(" never sent");
        if (r.worstLateSeconds() != null) b.append(" (worst ").append(r.worstLateSeconds()).append(" s late)");
        b.append("\n\nFeedback notes on file (newest 20): ").append(s.feedback().size())
                .append(". Read them in Settings, Account, Operator.\n");
        return b.toString();
    }

    private static String share(Share s) {
        return s.of() == 0 ? "no accounts old enough yet" : s.n() + " of " + s.of();
    }
}
