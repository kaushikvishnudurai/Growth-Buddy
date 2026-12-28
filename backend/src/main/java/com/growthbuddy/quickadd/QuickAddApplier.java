package com.growthbuddy.quickadd;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.growthbuddy.food.FoodService;
import com.growthbuddy.goal.GoalService;
import com.growthbuddy.habit.HabitService;
import com.growthbuddy.money.CaptureService;
import com.growthbuddy.money.MoneyService;
import com.growthbuddy.note.NoteService;
import com.growthbuddy.quickadd.QuickAddService.Intent;
import com.growthbuddy.reminder.ReminderService;
import com.growthbuddy.task.TaskService;
import com.growthbuddy.water.WaterService;
import com.growthbuddy.wellness.WellnessService;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * Quick add's intents applied on the server — what the app does after its
 * preview, for a message that arrived where there is no app: a WhatsApp text.
 * Each intent goes through the same service its own screen's API uses, one at a
 * time, so one refusal (a past reminder, an unknown habit) costs that line only.
 *
 * <p>Returns one plain line per intent, saved or not, for the reply. The
 * client-only controls (open a screen, start the timer, switch the theme) have
 * nothing to act on here and say so. A tracker the user switched off takes
 * nothing, as in the app.
 */
@Service
public class QuickAddApplier {

    private static final Logger log = LoggerFactory.getLogger(QuickAddApplier.class);

    /** Intent type -> the feature toggle that has to be on (the client's INTENT_FEATURE). */
    static final Map<String, String> FEATURE = Map.of(
            "habit", "habits", "habit_new", "habits", "water", "water", "expense", "money",
            "income", "money", "food", "food", "goal", "goals", "note", "notes", "reminder", "calendar");

    private final TaskService tasks;
    private final HabitService habits;
    private final WaterService water;
    private final WellnessService wellness;
    private final ReminderService reminders;
    private final FoodService food;
    private final NoteService notes;
    private final GoalService goals;
    private final MoneyService money;
    private final CaptureService capture;
    private final ObjectMapper json;

    public QuickAddApplier(TaskService tasks, HabitService habits, WaterService water, WellnessService wellness,
                           ReminderService reminders, FoodService food, NoteService notes, GoalService goals,
                           MoneyService money, CaptureService capture, ObjectMapper json) {
        this.tasks = tasks;
        this.habits = habits;
        this.water = water;
        this.wellness = wellness;
        this.reminders = reminders;
        this.food = food;
        this.notes = notes;
        this.goals = goals;
        this.money = money;
        this.capture = capture;
        this.json = json;
    }

    public List<String> habitNames(UUID userId) {
        return habits.names(userId);
    }

    /** One saved line and how to take it back. */
    private record Undo(String line, Runnable run) {}

    private record Batch(Instant at, List<Undo> undos) {}

    /** How long UNDO reaches back. Later than this the app's own lists are the place to fix it. */
    static final Duration UNDO_FOR = Duration.ofMinutes(30);

    /**
     * Each account's last message, for a reply of UNDO.
     * ponytail: in memory, newest 1000 accounts: a restart inside the half hour
     * answers "nothing to undo", never the wrong thing. A table if there are two instances.
     */
    private final Map<UUID, Batch> last = Collections.synchronizedMap(new LinkedHashMap<>() {
        @Override
        protected boolean removeEldestEntry(Map.Entry<UUID, Batch> e) {
            return size() > 1000;
        }
    });

    /**
     * Take back what the last message saved, newest first. Returns one line per
     * thing removed; empty when there is nothing (or it is over {@link #UNDO_FOR} old).
     */
    public List<String> undoLast(UUID userId, Instant now) {
        Batch b = last.remove(userId);
        if (b == null || b.at().isBefore(now.minus(UNDO_FOR))) return List.of();
        List<String> lines = new ArrayList<>();
        for (int i = b.undos().size() - 1; i >= 0; i--) {
            Undo u = b.undos().get(i);
            try {
                u.run().run();
                lines.add("Removed - " + u.line());
            } catch (Exception ex) {
                log.info("WhatsApp undo refused: {}", ex.getMessage());
                lines.add("Couldn't undo - " + u.line());
            }
        }
        return lines;
    }

    public List<String> apply(UUID userId, Map<String, Boolean> features, List<Intent> intents, LocalDate today) {
        List<String> lines = new ArrayList<>();
        List<Undo> undos = new ArrayList<>();
        for (Intent it : intents) {
            String feature = FEATURE.get(it.type());
            if (feature != null && features != null && Boolean.FALSE.equals(features.get(feature))) {
                lines.add("Skipped " + it.type().replace('_', ' ') + ": that tracker is switched off.");
                continue;
            }
            try {
                Runnable[] undo = new Runnable[1];
                String line = one(userId, it, today, undo);
                lines.add(line);
                if (undo[0] != null) undos.add(new Undo(line, undo[0]));
            } catch (Exception ex) {
                log.info("WhatsApp quick add {} refused: {}", it.type(), ex.getMessage());
                lines.add("Couldn't save the " + it.type().replace('_', ' ') + ": " + ex.getMessage());
            }
        }
        // UNDO means the message just answered: one that saved only things with no
        // undo clears the slot, or it would take back the message before it.
        if (!undos.isEmpty()) last.put(userId, new Batch(Instant.now(), undos));
        else if (!intents.isEmpty()) last.remove(userId);
        return lines;
    }

    /** True when a reply of UNDO would take something back. */
    public boolean canUndo(UUID userId) {
        return last.containsKey(userId);
    }

    /**
     * {@code undo[0]} is set when the write can be taken back. Sleep and mood
     * overwrite the day's entry, and a claimed payment was already there, so those
     * three have none: sending the right value again is the fix.
     */
    private String one(UUID userId, Intent it, LocalDate today, Runnable[] undo) {
        switch (it.type()) {
            case "task" -> {
                UUID id = tasks.createTitled(userId, it.title());
                undo[0] = () -> tasks.delete(userId, id);
                return "Task added: " + it.title();
            }
            case "task_done" -> {
                TaskService.Finished done = tasks.completeMatching(userId, it.title());
                if (done == null) return "No open task matches \"" + it.title() + "\".";
                undo[0] = () -> tasks.toggle(userId, done.id(), false);
                return "Done: " + done.title();
            }
            case "habit" -> {
                HabitService.Ticked hit = habits.tickNamed(userId, it.name());
                if (hit == null) return "No habit called \"" + it.name() + "\".";
                if (hit.changed()) undo[0] = () -> habits.toggleToday(userId, hit.id(), false);
                return "Habit ticked: " + hit.name();
            }
            case "habit_new" -> {
                UUID id = habits.createNamed(userId, it.name());
                undo[0] = () -> habits.delete(userId, id);
                return "New habit: " + it.name();
            }
            case "water" -> {
                UUID id = water.addMl(userId, it.amountMl());
                undo[0] = () -> water.deleteEntry(userId, id);
                return "Water: " + it.amountMl() + " ml";
            }
            case "sleep" -> {
                String[] times = sleepTimes(it.hours());
                wellness.saveSleepTimes(userId, it.date(), times[0], times[1], "ok".equals(it.quality()) ? "okay" : it.quality());
                return "Sleep: " + trim(it.hours()) + " h";
            }
            case "mood" -> {
                wellness.saveMoodWords(userId, it.mood(), it.energy());
                return "Mood: " + it.mood();
            }
            case "expense", "income" -> {
                // A payment automatic capture already booked: the sentence names it
                // (its note), instead of a second row for the same money.
                String claimed = capture.claimForTyped(userId, it.type(), java.math.BigDecimal.valueOf(it.amount()),
                        it.date() != null ? it.date() : today, it.note());
                if (claimed != null) {
                    return ("expense".equals(it.type()) ? "Expense: " : "Income: ") + it.amount()
                            + (it.note() == null || it.note().isBlank() ? "" : " (" + it.note() + ")")
                            + " - matched the payment already captured";
                }
                ObjectNode write = ledgerWrite(it, today, money.defaultAccountId(userId, it.type()));
                var res = money.applyLedger(userId, write);
                if (!res.path("rejected").isEmpty()) {
                    throw new IllegalArgumentException(res.path("rejected").get(0).path("reason").asText());
                }
                String rowId = write.path("upserts").get(0).path("id").asText();
                undo[0] = () -> {
                    ObjectNode del = json.createObjectNode();
                    del.putArray("deletes").add(rowId);
                    money.applyLedger(userId, del);
                };
                return ("expense".equals(it.type()) ? "Expense: " : "Income: ") + it.amount()
                        + (it.note() == null || it.note().isBlank() ? "" : " (" + it.note() + ")");
            }
            case "food" -> {
                UUID id = food.addNamed(userId, it.name(), it.meal(), it.kcal(), it.date());
                undo[0] = () -> food.deleteEntry(userId, id);
                return "Food: " + it.name();
            }
            case "reminder" -> {
                UUID id = reminders.createSpoken(userId, it.text(), it.date(), it.time(), it.endTime(), it.tag(),
                        it.repeat(), it.until(), it.notifyBefore());
                undo[0] = () -> reminders.delete(userId, id, "all", null);
                return "Reminder: " + it.text() + " - " + (it.date().equals(today) ? "today" : it.date().toString())
                        + (it.time() == null ? "" : " " + it.time().format(DateTimeFormatter.ofPattern("HH:mm")));
            }
            case "note" -> {
                UUID id = notes.createText(userId, it.text());
                undo[0] = () -> notes.delete(userId, id);
                return "Note saved.";
            }
            case "goal" -> {
                UUID id = goals.createTitled(userId, it.title());
                undo[0] = () -> goals.delete(userId, id);
                return "Goal added: " + it.title();
            }
            default -> {
                return "Open the app for that one (" + it.type() + ").";
            }
        }
    }

    /** The client's sleepPayloadFromHours: a wake at 07:00, the bedtime that makes the duration right. */
    static String[] sleepTimes(double hours) {
        int wake = 7 * 60;
        int bed = Math.floorMod(wake - (int) Math.round(hours * 60), 1440);
        return new String[] {String.format("%02d:%02d", bed / 60, bed % 60), "07:00"};
    }

    /**
     * One ledger upsert, in the shape POST /api/money/tx takes from the app, on the
     * account the app's own dialog would pick (FRC-3: with none, balances never moved).
     */
    ObjectNode ledgerWrite(Intent it, LocalDate today, String accountId) {
        ObjectNode body = json.createObjectNode();
        ObjectNode row = body.putArray("upserts").addObject()
                .put("kind", it.type())
                .put("id", UUID.randomUUID().toString())
                .put("amount", it.amount())
                .put("date", (it.date() != null ? it.date() : today).toString())
                .put("createdAt", System.currentTimeMillis());
        if (accountId != null) row.put("accountId", accountId);
        if ("expense".equals(it.type())) {
            row.put("category", "others").put("note", it.note() == null ? "" : it.note());
        } else {
            boolean salary = it.note() != null && it.note().toLowerCase(java.util.Locale.ROOT).contains("salary");
            row.put("source", salary ? "salary" : "other")
                    .put("label", it.note() == null || it.note().isBlank() ? "Income" : it.note());
        }
        return body;
    }

    private static String trim(double v) {
        return v == Math.rint(v) ? String.valueOf((long) v) : String.valueOf(v);
    }
}
