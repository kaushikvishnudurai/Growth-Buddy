package db.migration;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;

/**
 * What a migration asks before it changes anything: a new dev database has no tables when
 * Flyway runs (it runs before Hibernate), and a fresh install already has the new column.
 *
 * <p>In Java, not SQL: MySQL has no ADD COLUMN IF NOT EXISTS, and the SQL way round that
 * (PREPARE from a variable) broke on TiDB, which ran the ALTER with a garbled table name.
 */
final class Guard {

    private Guard() {}

    static boolean hasTable(Connection c, String table) throws SQLException {
        return count(c, "SELECT COUNT(*) FROM information_schema.tables "
                + "WHERE table_schema = DATABASE() AND table_name = ?", table);
    }

    static boolean hasColumn(Connection c, String table, String column) throws SQLException {
        return count(c, "SELECT COUNT(*) FROM information_schema.columns "
                + "WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?", table, column);
    }

    private static boolean count(Connection c, String sql, String... args) throws SQLException {
        try (PreparedStatement ps = c.prepareStatement(sql)) {
            for (int i = 0; i < args.length; i++) {
                ps.setString(i + 1, args[i]);
            }
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() && rs.getInt(1) > 0;
            }
        }
    }
}
