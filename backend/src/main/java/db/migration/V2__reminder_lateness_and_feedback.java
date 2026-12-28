package db.migration;

import java.sql.Connection;
import java.sql.Statement;
import org.flywaydb.core.api.migration.BaseJavaMigration;
import org.flywaydb.core.api.migration.Context;

public class V2__reminder_lateness_and_feedback extends BaseJavaMigration {

    @Override
    public void migrate(Context context) throws Exception {
        Connection c = context.getConnection();
        try (Statement st = c.createStatement()) {
            // How late the server took a reminder occurrence to send (ReminderPunctuality).
            // NULL: a snooze, or from before.
            if (Guard.hasTable(c, "reminder_dispatch_log")
                    && !Guard.hasColumn(c, "reminder_dispatch_log", "late_seconds")) {
                st.execute("ALTER TABLE reminder_dispatch_log ADD COLUMN late_seconds INT NULL");
            }
            // A note to whoever runs the app (POST /api/feedback, user/FeedbackController), read in
            // Settings, Account, Operator. Plain JDBC, no entity.
            st.execute("""
                    CREATE TABLE IF NOT EXISTS feedback (
                      id char(36) NOT NULL,
                      user_id char(36) NOT NULL,
                      screen varchar(40) DEFAULT NULL,
                      build varchar(12) DEFAULT NULL,
                      body varchar(1000) NOT NULL,
                      created_at datetime(6) NOT NULL,
                      PRIMARY KEY (id),
                      KEY ix_feedback_user (user_id),
                      KEY ix_feedback_time (created_at)
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
                    """);
        }
    }
}
