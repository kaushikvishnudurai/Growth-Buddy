package db.migration;

import java.sql.Statement;
import org.flywaydb.core.api.migration.BaseJavaMigration;
import org.flywaydb.core.api.migration.Context;

/**
 * Task templates were removed from the app: drop their key from every user's ui_prefs.
 * The rest of that JSON (theme, language, reminder lead...) stays.
 */
public class V1__remove_task_templates extends BaseJavaMigration {

    @Override
    public void migrate(Context context) throws Exception {
        if (!Guard.hasColumn(context.getConnection(), "users", "ui_prefs")) {
            return;
        }
        try (Statement st = context.getConnection().createStatement()) {
            st.executeUpdate("UPDATE users SET ui_prefs = JSON_REMOVE(ui_prefs, '$.taskTemplates') "
                    + "WHERE JSON_CONTAINS_PATH(ui_prefs, 'one', '$.taskTemplates')");
        }
    }
}
