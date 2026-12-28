package com.growthbuddy.reminder;

import static org.assertj.core.api.Assertions.assertThat;

import com.growthbuddy.user.User;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** What counts as late, and what counts as never sent. */
class ReminderPunctualityTest {

    private static final LocalDate DAY = LocalDate.of(2026, 12, 20);

    private static User kolkata() {
        User u = new User();
        u.setTimezone("Asia/Kolkata");
        return u;
    }

    private static CalendarReminder at(String time, Integer before) {
        CalendarReminder r = new CalendarReminder();
        r.setId(UUID.randomUUID());
        r.setTime(LocalTime.parse(time));
        r.setNotifyBefore(before);
        return r;
    }

    @Test
    void latenessIsCountedFromTheRingNotTheEvent() {
        CalendarReminder r = at("09:00", 10); // rings 08:50 IST = 03:20Z
        Instant tick = Instant.parse("2026-12-20T03:22:00Z");
        assertThat(ReminderDeliveryScheduler.lateSeconds(kolkata(), r, DAY, tick, r.getId(), tick.plusSeconds(3)))
                .isEqualTo(123);
    }

    @Test
    void aReminderMadeInsideItsLeadIsMeasuredFromItsOwnTime() {
        CalendarReminder r = at("09:00", 10);
        Instant tick = Instant.parse("2026-12-20T03:30:00Z");
        assertThat(ReminderDeliveryScheduler.lateSeconds(kolkata(), r, DAY, tick, r.getId(), tick)).isZero();
    }

    @Test
    void missedNeedsAPastRingInsideTheMeasuredDaysAndAReminderThatExisted() {
        Instant now = Instant.parse("2026-12-21T00:00:00Z");
        Instant since = Instant.parse("2026-12-15T00:00:00Z");
        CalendarReminder r = at("09:00", 0);
        assertThat(ReminderPunctuality.wasDue(r, kolkata(), DAY, now, since)).isTrue();
        assertThat(ReminderPunctuality.wasDue(r, kolkata(), DAY.plusDays(1), now, since)).as("still to come").isFalse();
        assertThat(ReminderPunctuality.wasDue(r, kolkata(), DAY.minusDays(6), now, since)).as("before measuring").isFalse();
        r.setCreatedAt(Instant.parse("2026-12-20T12:00:00Z"));
        assertThat(ReminderPunctuality.wasDue(r, kolkata(), DAY, now, since)).as("made that evening").isFalse();
    }
}
