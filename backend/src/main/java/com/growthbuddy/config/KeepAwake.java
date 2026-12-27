package com.growthbuddy.config;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Render's free plan sleeps a service after 15 idle minutes, and a sleeping one
 * sends no reminders. A GitHub Actions pinger was answered with 429 on every
 * run, so the app pings itself.
 */
// ponytail: a self-ping through the public URL counts as inbound traffic, but it cannot wake an
// instance that is already asleep; delete this when the service moves to an always-on host.
@Component
public class KeepAwake {

    private static final Logger log = LoggerFactory.getLogger(KeepAwake.class);

    /** Set by Render; null elsewhere, so this does nothing locally. */
    private final String url = System.getenv("RENDER_EXTERNAL_URL");
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(20)).build();

    @Scheduled(fixedDelay = 600_000, initialDelay = 600_000)
    void ping() {
        if (url == null) return;
        try {
            int status = http.send(
                    HttpRequest.newBuilder(URI.create(url + "/actuator/health")).timeout(Duration.ofSeconds(30)).build(),
                    HttpResponse.BodyHandlers.discarding()).statusCode();
            if (status != 200) log.warn("[keep-awake] self-ping got HTTP {}", status);
        } catch (Exception e) { // the next ping tries again
            log.warn("[keep-awake] self-ping failed: {}", e.toString());
        }
    }
}
