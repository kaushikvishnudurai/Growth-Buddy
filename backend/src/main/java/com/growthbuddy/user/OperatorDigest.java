package com.growthbuddy.user;

import com.growthbuddy.mail.MailService;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Monday 09:00 IST: {@link OperatorStats} emailed to each operator who has a verified account.
 * ponytail: no sent-stamp, so a host asleep at that minute skips the week; the
 * same numbers are always live in Settings, Account, Operator.
 */
@Component
public class OperatorDigest {

    private static final Logger log = LoggerFactory.getLogger(OperatorDigest.class);

    private final UserRepository users;
    private final OperatorStats stats;
    private final MailService mail;

    public OperatorDigest(UserRepository users, OperatorStats stats, MailService mail) {
        this.users = users;
        this.stats = stats;
        this.mail = mail;
    }

    @Scheduled(cron = "0 0 9 * * MON", zone = "Asia/Kolkata")
    public void send() {
        String body = null;
        for (String email : AdminAccess.emails()) {
            if (users.findByEmail(email).filter(User::isEmailVerified).isEmpty()) continue;
            try {
                if (body == null) body = OperatorStats.asText(stats.read(Instant.now()));
                mail.sendPlain(email, "Growth Buddy this week", body);
            } catch (Exception ex) {
                log.warn("Operator digest failed: {}", ex.getMessage());
            }
        }
    }
}
