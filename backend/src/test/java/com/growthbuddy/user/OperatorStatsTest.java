package com.growthbuddy.user;

import static org.assertj.core.api.Assertions.assertThat;

import com.growthbuddy.user.OperatorStats.Life;
import com.growthbuddy.user.OperatorStats.Share;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;

/** Who counts, and out of how many: an account too young to have come back is in neither number. */
class OperatorStatsTest {

    private static final Instant NOW = Instant.parse("2026-12-27T12:00:00Z");

    private static Life life(double joinedDaysAgo, Double firstAfter, Double lastAfter) {
        Instant j = NOW.minus(Duration.ofMinutes((long) (joinedDaysAgo * 1440)));
        return new Life(j, plus(j, firstAfter), plus(j, lastAfter));
    }

    private static Instant plus(Instant j, Double days) {
        return days == null ? null : j.plus(Duration.ofMinutes((long) (days * 1440)));
    }

    @Test
    void retentionLeavesOutAccountsTooYoungToHaveReturned() {
        List<Life> lives = List.of(life(20, 0.1, 9.0), life(20, 0.1, 2.0), life(20, null, null), life(7.5, 0.1, 7.2));
        assertThat(OperatorStats.stayed(lives, NOW, 7)).isEqualTo(new Share(1, 3));
        assertThat(OperatorStats.stayed(lives, NOW, 1)).isEqualTo(new Share(3, 4));
        assertThat(OperatorStats.stayed(lives, NOW, 30)).isEqualTo(new Share(0, 0));
    }

    @Test
    void dayOneMeansSomethingLoggedInsideTheFirstDay() {
        List<Life> lives = List.of(life(5, 0.5, 1.0), life(5, 3.0, 3.0), life(5, null, 4.0), life(0.2, 0.1, 0.1));
        assertThat(OperatorStats.firstDay(lives, NOW)).isEqualTo(new Share(1, 3));
    }
}
