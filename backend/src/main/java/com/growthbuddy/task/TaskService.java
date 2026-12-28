package com.growthbuddy.task;

import com.growthbuddy.common.ApiException;
import com.growthbuddy.common.VisibleText;
import com.growthbuddy.goal.GoalService;
import com.growthbuddy.user.ProgressService;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class TaskService {

    private final TaskRepository repo;
    private final TaskHistoryRepository historyRepo;
    private final ProgressService progress;
    private final GoalService goals;

    public TaskService(TaskRepository repo, TaskHistoryRepository historyRepo, ProgressService progress,
            GoalService goals) {
        this.repo = repo;
        this.historyRepo = historyRepo;
        this.progress = progress;
        this.goals = goals;
    }

    /**
     * The goal a task may be put on: one of the user's own. Someone else's goal
     * (or a deleted one) answers like a missing one, so ids can't be probed.
     */
    UUID ownGoal(UUID userId, UUID goalId) {
        if (goalId != null && !goals.ownsGoal(userId, goalId)) {
            throw ApiException.notFound("Goal");
        }
        return goalId;
    }

    @Transactional(readOnly = true)
    public List<TaskResponse> list(UUID userId) {
        // The stored priority, never a display override: overdue sorts first on the
        // client (taskRank). Writing High here overruled a user who set it back to Low.
        List<Task> tasks = repo.findByUserIdAndDeletedAtIsNullOrderByCreatedAtAsc(userId);
        return responsesFor(userId, tasks);
    }

    @Transactional
    public TaskResponse create(UUID userId, CreateTaskRequest req) {
        Task t = new Task();
        t.setUserId(userId);
        t.setTitle(VisibleText.require(req.title(), "Title"));
        t.setNotes(req.notes());
        t.setPriority(req.priority() != null ? req.priority() : Priority.Medium);
        t.setDueAt(checkDueAt(req.dueAt()));
        t.setGoalId(ownGoal(userId, req.goalId()));
        return responseFor(userId, repo.save(t));
    }

    @Transactional(isolation = Isolation.READ_COMMITTED) // TiDB: see ProgressService.lockUser
    public TaskResponse update(UUID userId, UUID id, UpdateTaskRequest req) {
        if (req.done() != null) {
            // Same lock toggle takes: without it a done=true here and a tick at
            // once both paid the XP, or deadlocked on the history insert.
            progress.lockUser(userId);
        }
        Task t = require(userId, id);
        if (req.title() != null) {
            t.setTitle(VisibleText.require(req.title(), "Title"));
        }
        if (req.notes() != null) {
            t.setNotes(req.notes());
        }
        if (req.priority() != null) {
            t.setPriority(req.priority());
        }
        Instant oldDue = t.getDueAt();
        t.setDueAt(resolveDueAt(oldDue, checkDueAt(req.dueAt()), req.clearDueAt()));
        if (isPush(oldDue, t.getDueAt())) {
            t.setPushCount(t.getPushCount() + 1);
        }
        if (req.done() != null) {
            setDone(t, req.done());
        }
        if (req.paused() != null) {
            t.setPaused(req.paused());
        }
        if (Boolean.TRUE.equals(req.clearGoal())) {
            t.setGoalId(null);
        } else if (req.goalId() != null) {
            t.setGoalId(ownGoal(userId, req.goalId()));
        }
        return responseFor(userId, repo.save(t));
    }

    @Transactional(isolation = Isolation.READ_COMMITTED) // TiDB: see ProgressService.lockUser
    public TaskResponse toggle(UUID userId, UUID id) {
        return toggle(userId, id, null);
    }

    /**
     * {@code done} given: set it, and an unchanged one writes nothing (HOS-6: a
     * stale tab's "done" used to flip a done task back open). Null flips, for
     * builds that send no body.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED) // TiDB: see ProgressService.lockUser
    public TaskResponse toggle(UUID userId, UUID id, Boolean done) {
        progress.lockUser(userId); // before the history insert: see ProgressService.lockUser
        Task t = require(userId, id);
        boolean target = done != null ? done : !t.isDone();
        if (target == t.isDone()) {
            return responseFor(userId, t);
        }
        setDone(t, target);
        return responseFor(userId, repo.save(t));
    }

    @Transactional(readOnly = true)
    public List<TaskHistoryResponse> history(UUID userId, UUID id) {
        require(userId, id);
        return historyRepo.findByUserIdAndTaskIdOrderByChangedAtDesc(userId, id)
                .stream().map(TaskHistoryResponse::from).toList();
    }

    @Transactional
    public void delete(UUID userId, UUID id) {
        Task t = require(userId, id);
        t.setDeletedAt(Instant.now());
        // Off its goal too: a soft-deleted task that is done and still linked
        // reads as one the midnight sweep cleared, which the goal counts.
        t.setGoalId(null);
        repo.save(t);
        historyRepo.deleteByUserIdAndTaskId(userId, id);
    }

    private void setDone(Task t, boolean done) {
        boolean wasDone = t.isDone();
        t.setDone(done);
        Instant now = Instant.now();
        t.setDoneAt(done ? now : null);
        if (!wasDone && done) {
            // XP on the task's first completion only. Un-ticking takes nothing back,
            // so paying every re-tick let a toggle loop farm XP. History still gets a
            // row each time: the score's per-day counts are distinct tasks, and a
            // task reopened and finished on a later day really was done that day.
            boolean firstCompletion = historyRepo.countByUserIdAndTaskId(t.getUserId(), t.getId()) == 0;
            TaskHistory h = new TaskHistory();
            h.setUserId(t.getUserId());
            h.setTaskId(t.getId());
            h.setChangedAt(now);
            h.setPriority((t.getPriority() != null ? t.getPriority() : Priority.Medium).name());
            h.setDueAt(t.getDueAt());
            historyRepo.save(h);
            if (firstCompletion) {
                progress.awardTaskCompletion(t.getUserId());
            }
        }
    }

    /**
     * tasks.due_at is a TIMESTAMP: 1970-01-01..2038-01-19 UTC on MySQL and TiDB.
     * Outside it the insert fails as a data truncation (HOS-1). ponytail: refuse
     * at the boundary rather than migrate prod to DATETIME; the column change is
     * the upgrade path if anyone needs a task due after 2037.
     */
    private static final Instant DUE_MIN = Instant.parse("1970-01-02T00:00:00Z");
    private static final Instant DUE_MAX = Instant.parse("2038-01-01T00:00:00Z");

    static Instant checkDueAt(Instant dueAt) {
        if (dueAt != null && (dueAt.isBefore(DUE_MIN) || !dueAt.isBefore(DUE_MAX))) {
            throw ApiException.badRequest("Pick a due date between 1970 and 2037.");
        }
        return dueAt;
    }

    /**
     * Which due date an update lands on. An explicit clear wins, a supplied
     * value is taken, and no value at all leaves the current one — the "null
     * means leave it alone" rule the rest of {@link UpdateTaskRequest} follows.
     */
    /**
     * A due date moved later counts as a push. ponytail: "later by 12h or more"
     * rather than "a later day in the user's zone", so this needs no clock; a
     * morning task moved to the evening counts too. Inject UserClock if that matters.
     */
    static boolean isPush(Instant before, Instant after) {
        return before != null && after != null && !after.isBefore(before.plus(Duration.ofHours(12)));
    }

    /** Tasks ticked off in the last {@code days}, swept ones included: what Insights times. */
    @Transactional(readOnly = true)
    public List<FinishedTask> finished(UUID userId, int days) {
        Instant since = Instant.now().minus(Duration.ofDays(Math.max(1, Math.min(days, 180))));
        return repo.findByUserIdAndDoneAtAfter(userId, since).stream()
                .map(t -> new FinishedTask(t.getPriority(), t.getCreatedAt(), t.getDoneAt()))
                .toList();
    }

    static Instant resolveDueAt(Instant current, Instant requested, Boolean clear) {
        if (Boolean.TRUE.equals(clear)) {
            return null;
        }
        return requested != null ? requested : current;
    }

    private TaskResponse responseFor(UUID userId, Task t) {
        return responsesFor(userId, List.of(t)).get(0);
    }

    /** Completion count and last completion for every task, from one grouped history query. */
    private List<TaskResponse> responsesFor(UUID userId, List<Task> tasks) {
        if (tasks.isEmpty()) {
            return List.of();
        }
        Map<UUID, Object[]> stats = new HashMap<>();
        for (Object[] row : historyRepo.summarize(userId, tasks.stream().map(Task::getId).toList())) {
            stats.put((UUID) row[0], row);
        }
        return tasks.stream().map(t -> {
            Object[] row = stats.get(t.getId());
            return row == null
                    ? TaskResponse.from(t, 0, null)
                    : TaskResponse.from(t, ((Number) row[1]).longValue(), (Instant) row[2]);
        }).toList();
    }

    private Task require(UUID userId, UUID id) {
        return repo.findByIdAndUserIdAndDeletedAtIsNull(id, userId)
                .orElseThrow(() -> ApiException.notFound("Task"));
    }

    /* ---- Quick add from WhatsApp (QuickAddApplier), where the DTOs can't reach ---- */

    @Transactional
    public UUID createTitled(UUID userId, String title) {
        return create(userId, new CreateTaskRequest(title, null, null, null, null)).id();
    }

    /** What {@link #completeMatching} ticked. */
    public record Finished(UUID id, String title) {}

    /** Ticks off the open task whose title best matches {@code words}; null for none. */
    @Transactional
    public Finished completeMatching(UUID userId, String words) {
        Task best = bestMatch(repo.findByUserIdAndDeletedAtIsNullOrderByCreatedAtAsc(userId).stream()
                .filter(t -> !t.isDone()).toList(), words);
        if (best == null) return null;
        toggle(userId, best.getId());
        return new Finished(best.getId(), best.getTitle());
    }

    /** Same title, else the title inside the words or the words inside the title; the closest length wins. */
    static Task bestMatch(List<Task> open, String words) {
        String w = words == null ? "" : words.strip().toLowerCase(java.util.Locale.ROOT);
        if (w.isEmpty()) return null;
        Task best = null;
        int bestScore = Integer.MAX_VALUE;
        for (Task t : open) {
            String title = t.getTitle() == null ? "" : t.getTitle().strip().toLowerCase(java.util.Locale.ROOT);
            if (title.isEmpty()) continue;
            int score = title.equals(w) ? 0
                    : title.contains(w) || w.contains(title) ? 1 + Math.abs(title.length() - w.length())
                    : Integer.MAX_VALUE;
            if (score < bestScore) {
                best = t;
                bestScore = score;
            }
        }
        return best;
    }
}
