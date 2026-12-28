-- Task templates were removed from the app: drop their key from every user's
-- ui_prefs. The rest of that JSON (theme, language, reminder lead...) stays.
-- Guarded: Flyway runs before Hibernate, so a brand-new dev database has no users table yet.
SET @gb_sql := (SELECT IF(COUNT(*) = 1,
                  'UPDATE users SET ui_prefs = JSON_REMOVE(ui_prefs, ''$.taskTemplates'') WHERE JSON_CONTAINS_PATH(ui_prefs, ''one'', ''$.taskTemplates'')',
                  'SELECT 1')
                FROM information_schema.columns
                WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'ui_prefs');
PREPARE gb_stmt FROM @gb_sql;
EXECUTE gb_stmt;
DEALLOCATE PREPARE gb_stmt;
