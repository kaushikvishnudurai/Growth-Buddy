package com.growthbuddy.reminder;

import com.growthbuddy.common.UserZone;
import com.growthbuddy.common.WorkWeek;
import com.growthbuddy.user.User;
import com.growthbuddy.user.UserRepository;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * Did the server's reminders go out, and on time? Over the last {@value #DAYS}
 * finished days: sent within {@value #ON_TIME_SECONDS} seconds, sent later, and
 * never sent at all (the host was asleep past the 5-minute catch-up window, which
 * leaves no dispatch-log row, so the log alone would read 100%).
 *
 * <p>Server delivery only (bell, WhatsApp, web push). The phone app rings from its
 * own alarm queue, which nothing reports back.
 *
 * ponytail: walks every timed reminder for each day on request; an operator opens
 * this now and then. Precompute nightly if it ever takes seconds.
 */
@Service
public class ReminderPunctuality {

    static final int DAYS = 7;
    /** The scheduler ticks once a minute, so a minute late is its own grain. */
    static final int ON_TIME_SECONDS = 90;

    public record Report(int days, int onTime, int late, int missed, Integer worstLateSeconds) {}

    private final CalendarReminderRepository reminders;
    private final ReminderDoneRepository done;
    private final ReminderService service;
    private final UserRepository users;
    private final JdbcTemplate jdbc;

    public ReminderPunctuality(CalendarReminderRepository reminders, ReminderDoneRepository done,
                               ReminderService service, UserRepository users, JdbcTemplate jdbc) {
        this.reminders = reminders;
        this.done = done;
        this.service = service;
        this.users = users;
        this.jdbc = jdbc;
    }

    public Report report(Instant now) {
        int onTime = 0;
        int late = 0;
        Integer worst = null;
        for (Integer s : jdbc.queryForList(
                "SELECT late_seconds FROM reminder_dispatch_log WHERE late_seconds IS NOT NULL AND created_at >= ?",
                Integer.class, java.sql.Timestamp.from(now.minus(Duration.ofDays(DAYS))))) {
            if (s <= ON_TIME_SECONDS) onTime++;
            else late++;
            worst = worst == null ? s : Math.max(worst, s);
        }
        return new Report(DAYS, onTime, late, missed(now), worst);
    }

    /** Occurrences of the reminders that exist now with no dispatch row and no tick. */
    private int missed(Instant now) {
        List<CalendarReminder> timed = reminders.findDeliverable(true, false, false);
        if (timed.isEmpty()) return 0;
        // Rows from before late_seconds existed say nothing about the days before it:
        // the first measured row is where counting starts.
        java.sql.Timestamp first = jdbc.queryForObject(
                "SELECT MIN(created_at) FROM reminder_dispatch_log WHERE late_seconds IS NOT NULL",
                java.sql.Timestamp.class);
        if (first == null) return 0;
        Map<UUID, User> byId = users.findAllById(timed.stream().map(CalendarReminder::getUserId).distinct().toList())
                .stream().filter(u -> !u.isPendingDeletion()).collect(Collectors.toMap(User::getId, Function.identity()));
        LocalDate utc = LocalDate.ofInstant(now, java.time.ZoneOffset.UTC);
        List<LocalDate> days = java.util.stream.IntStream.rangeClosed(-1, DAYS + 1)
                .mapToObj(utc::minusDays).toList();
        List<UUID> ids = timed.stream().map(CalendarReminder::getId).toList();
        Set<String> handled = new HashSet<>();
        jdbc.query("SELECT reminder_id, occurrence_date FROM reminder_dispatch_log WHERE occurrence_date >= ?",
                rs -> { handled.add(rs.getString(1) + "|" + rs.getObject(2, LocalDate.class)); },
                java.sql.Date.valueOf(utc.minusDays(DAYS + 1)));
        for (Object[] row : done.findDone(ids, days)) handled.add(row[0] + "|" + row[1]);
        int missed = 0;
        for (CalendarReminder r : timed) {
            User u = byId.get(r.getUserId());
            if (u == null) continue;
            for (LocalDate day : days) {
                if (!handled.contains(r.getId() + "|" + day)
                        && wasDue(r, u, day, now, first.toInstant())
                        && service.occursOn(r, day, WorkWeek.fromPrefs(u.getUiPrefs()))) {
                    missed++;
                }
            }
        }
        return missed;
    }

    /**
     * Its ring moment fell inside the measured window, is past catching up, and the
     * reminder already existed. One whose time moved since still has that day's
     * dispatch row, so it is not counted missed.
     */
    static boolean wasDue(CalendarReminder r, User u, LocalDate day, Instant now, Instant since) {
        ZoneId zone = UserZone.of(u.getTimezone());
        Instant at = ReminderDeliveryScheduler.ringAt(day, r.getTime(), zone, Duration.ZERO);
        Instant created = r.getCreatedAt();
        return at.isBefore(now.minus(Duration.ofMinutes(10)))
                && at.isAfter(now.minus(Duration.ofDays(DAYS)))
                && at.isAfter(since)
                && (created == null || created.isBefore(at));
    }
}
