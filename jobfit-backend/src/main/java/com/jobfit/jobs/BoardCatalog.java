package com.jobfit.jobs;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** A single publisher commits only after both readers have validated the same bytes. */
@Component
final class BoardCatalog {
    private static final Logger LOG = LoggerFactory.getLogger(BoardCatalog.class);
    private final ObjectMapper json;
    private final DiscoveryRanker ranker;
    private final Path root;
    private volatile JobBoard current;

    BoardCatalog(ObjectMapper json, DiscoveryRanker ranker, @Value("${jobfit.board.file:}") String file,
                 @Value("${jobfit.board.dir:}") String dir) throws IOException {
        this.json = json;
        this.ranker = ranker;
        root = dir.isBlank() ? null : Path.of(dir);
        if (root == null) {
            current = new JobBoard(json, file);
        } else {
            if (!file.isBlank() || !ranker.enabled()) throw new IOException("动态岗位库需要独立目录和排序服务");
            current = load(pointer(root.resolve("state/active"))[0]);
        }
    }

    JobBoard current() { return current; }

    record Update(String state, OffsetDateTime lastSuccess, OffsetDateTime nextCheck) {}

    Update update() {
        if (root == null) return null;
        Path status = root.resolve("files/status.json");
        try {
            if (Files.isRegularFile(status, LinkOption.NOFOLLOW_LINKS) && Files.size(status) <= 8192) {
                var data = json.readTree(Files.readAllBytes(status));
                var state = data.path("state").asText();
                if (Set.of("activated", "unchanged", "checking", "failed", "blocked").contains(state)) {
                    var success = data.path("lastSuccess").asText(null);
                    var next = data.path("nextCheck").asText(null);
                    var lastSuccess = success == null ? null : OffsetDateTime.parse(success);
                    var nextCheck = next == null ? null : OffsetDateTime.parse(next);
                    var now = OffsetDateTime.now();
                    if ("checking".equals(state)) {
                        if (OffsetDateTime.parse(data.path("startedAt").asText()).plusHours(1).isBefore(now)) {
                            state = "delayed";
                        }
                    } else if (nextCheck == null || nextCheck.plusMinutes(2).isBefore(now)) {
                        state = "delayed";
                    }
                    return new Update(state, lastSuccess, nextCheck);
                }
            }
        } catch (IOException | RuntimeException ignored) {
            // An unavailable scheduler must never make the job list unavailable.
        }
        return new Update("unavailable", null, null);
    }

    private String[] pointer(Path path) throws IOException {
        if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS) || Files.size(path) > 132) {
            throw new IOException("岗位库指针不可用");
        }
        String value = Files.readString(path, StandardCharsets.US_ASCII).strip();
        if (!value.matches("[0-9a-f]{64}( [0-9a-f]{64})?")) throw new IOException("岗位库指针格式无效");
        return value.split(" ");
    }

    private JobBoard load(String digest) throws IOException {
        Path path = root.resolve("files").resolve(digest + ".board.jsonl");
        if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) throw new IOException("岗位文件不可用");
        JobBoard board = new JobBoard(json, path.toString());
        if (!digest.equals(board.version())) throw new IOException("精简包摘要不一致");
        return board;
    }

    synchronized boolean refresh() throws IOException {
        if (root == null) return false;
        Path proposal = root.resolve("files/candidate");
        if (!Files.exists(proposal)) return false;
        String[] change = pointer(proposal);
        if (change.length != 2) throw new IOException("候选指针缺少批次");
        var before = current;
        if (!before.version().equals(change[0]) || change[0].equals(change[1])) return false;
        var after = load(change[1]);
        var oldInfo = before.info();
        var next = after.info();
        var today = LocalDate.now(JobBoard.ZONE);
        if (next.asOf().isBefore(oldInfo.asOf()) || next.asOf().isAfter(today)
                || next.latest().isBefore(oldInfo.latest()) || next.latest().isAfter(next.asOf())
                || next.latest().isBefore(today.minusDays(6)) || next.tagged() == 0
                || before.all().stream().filter(j -> after.lookup(j.id()) == null).count() * 4 > oldInfo.count()) {
            throw new IOException("岗位批次过旧或变动异常");
        }
        // Existing readers retain 'before' while the new index is built and probed.
        ranker.verify(after);
        Path active = root.resolve("state/active");
        if (!Files.exists(proposal) || !before.version().equals(pointer(active)[0])
                || !java.util.Arrays.equals(change, pointer(proposal))) return false;
        Path temp = Files.createTempFile(active.getParent(), ".publishing-", ".tmp");
        try {
            Files.writeString(temp, change[1] + " " + change[0] + "\n", StandardCharsets.US_ASCII);
            try (var out = FileChannel.open(temp, StandardOpenOption.WRITE)) {
                out.force(true);
            }
            Files.move(temp, active, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            current = after;
        } finally {
            Files.deleteIfExists(temp);
        }
        LOG.info("Activated job batch {} with {} entries", next.batch(), next.count());
        return true;
    }

    @Component
    @ConditionalOnProperty(name = "jobfit.board.dir")
    @EnableScheduling
    static class Poller {
        private final BoardCatalog catalog;

        Poller(BoardCatalog catalog) { this.catalog = catalog; }

        @Scheduled(fixedDelayString = "${jobfit.board.poll-ms:15000}")
        void poll() {
            try {
                catalog.refresh();
            } catch (IOException | RuntimeException failure) {
                // Parser messages may include source text. Log only the failure type.
                LOG.warn("Kept job batch {} after update failure ({})", catalog.current().info().batch(),
                        failure.getClass().getSimpleName());
            }
        }
    }
}
