-- How late the server took a reminder occurrence to send (ReminderPunctuality). NULL: a snooze, or from before.
-- Guarded: a new dev database has no such table yet (Flyway runs before Hibernate), and one built
-- from tableCreationQueries.sql already has the column.
SET @gb_sql := (SELECT IF(
                  (SELECT COUNT(*) FROM information_schema.tables
                    WHERE table_schema = DATABASE() AND table_name = 'reminder_dispatch_log') = 1
                  AND (SELECT COUNT(*) FROM information_schema.columns
                    WHERE table_schema = DATABASE() AND table_name = 'reminder_dispatch_log'
                      AND column_name = 'late_seconds') = 0,
                  'ALTER TABLE reminder_dispatch_log ADD COLUMN late_seconds INT NULL',
                  'SELECT 1'));
PREPARE gb_stmt FROM @gb_sql;
EXECUTE gb_stmt;
DEALLOCATE PREPARE gb_stmt;

-- A note to whoever runs the app (POST /api/feedback, user/FeedbackController), read in
-- Settings, Account, Operator. Plain JDBC, no entity.
CREATE TABLE IF NOT EXISTS `feedback` (
  `id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `screen` varchar(40) DEFAULT NULL,
  `build` varchar(12) DEFAULT NULL,
  `body` varchar(1000) NOT NULL,
  `created_at` datetime(6) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `ix_feedback_user` (`user_id`),
  KEY `ix_feedback_time` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
