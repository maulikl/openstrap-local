package ingest

import (
	"context"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sync"
	"time"

	"openstrap-local/internal/model"
)

const (
	maxInboxFileBytes      = int64(2) << 30
	maxConsecutiveFailures = 3
)

// Watcher polls DATA_DIR/inbox and ingests files only after their size and
// mtime have stopped changing between two polls, so an SMB copy in progress is
// never read half-written.
type Watcher struct {
	ing      *Ingester
	interval time.Duration
	mu       sync.Mutex
	seen     map[string]fileMark
	failures map[string]int
}

type fileMark struct {
	size  int64
	mtime time.Time
}

// NewWatcher creates a watcher (default 15s poll).
func NewWatcher(ing *Ingester, interval time.Duration) *Watcher {
	if interval <= 0 {
		interval = 15 * time.Second
	}
	return &Watcher{
		ing: ing, interval: interval,
		seen: map[string]fileMark{}, failures: map[string]int{},
	}
}

// Run polls until ctx is cancelled.
func (w *Watcher) Run(ctx context.Context) {
	t := time.NewTicker(w.interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			_, _, _ = w.scan(ctx, true)
		}
	}
}

// ScanInbox ingests settled files (manual API trigger). Like the background
// poll it waits until a file's size and mtime have been stable between two
// scans, so still-growing files are never read mid-copy.
func (w *Watcher) ScanInbox(ctx context.Context) (int, []model.UploadRun, error) {
	return w.scan(ctx, true)
}

func (w *Watcher) scan(ctx context.Context, settled bool) (int, []model.UploadRun, error) {
	return w.scanAny(ctx, settled)
}

func (w *Watcher) scanAny(ctx context.Context, requireSettled bool) (int, []model.UploadRun, error) {
	files, err := w.ing.InboxFiles()
	if err != nil {
		return 0, nil, err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.seen == nil {
		w.seen = map[string]fileMark{}
	}
	if w.failures == nil {
		w.failures = map[string]int{}
	}
	var runs []model.UploadRun
	for _, path := range files {
		if ctx.Err() != nil {
			break
		}
		info, err := os.Stat(path)
		if err != nil {
			continue
		}
		mark := fileMark{size: info.Size(), mtime: info.ModTime()}
		if requireSettled {
			prev, ok := w.seen[path]
			if !ok || prev != mark {
				w.seen[path] = mark
				continue // wait for the next poll
			}
		}
		if info.Size() > maxInboxFileBytes {
			log.Printf("watcher: %s exceeds the 2 GiB limit (%d bytes); moving to failed", filepath.Base(path), info.Size())
			cause := fmt.Errorf("file exceeds the 2 GiB limit (%d bytes)", info.Size())
			if merr := moveInboxFileToFailed(path, cause); merr != nil {
				log.Printf("watcher: move oversized %s to failed: %v", path, merr)
				continue
			}
			delete(w.seen, path)
			delete(w.failures, path)
			continue
		}
		run, err := w.ing.IngestFile(ctx, path, filepath.Base(path), false)
		if err != nil {
			if ctx.Err() != nil {
				break // shutting down; do not count cancellation as a file failure
			}
			log.Printf("watcher: ingest %s failed: %v", filepath.Base(path), err)
			w.seen[path] = mark
			w.failures[path]++
			if w.failures[path] >= maxConsecutiveFailures {
				log.Printf("watcher: %s failed %d times; moving to failed", filepath.Base(path), w.failures[path])
				if merr := moveInboxFileToFailed(path, err); merr != nil {
					log.Printf("watcher: move %s to failed: %v", path, merr)
					continue
				}
				delete(w.failures, path)
				delete(w.seen, path)
			}
			continue
		}
		delete(w.seen, path)
		delete(w.failures, path)
		runs = append(runs, run)
		if err := archiveInboxFile(path); err != nil {
			// Leaving it in place is safe: the next scan hits the duplicate
			// snapshot path and does no work.
			log.Printf("watcher: archive %s: %v", filepath.Base(path), err)
		}
	}
	return len(files), runs, nil
}

func archiveInboxFile(path string) error {
	dir := filepath.Join(filepath.Dir(path), "processed")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	dst := filepath.Join(dir, filepath.Base(path))
	if _, err := os.Stat(dst); err == nil {
		dst = filepath.Join(dir, time.Now().UTC().Format("20060102T150405.000000000-")+filepath.Base(path))
	}
	return os.Rename(path, dst)
}

func moveInboxFileToFailed(path string, cause error) error {
	dir := filepath.Join(filepath.Dir(path), "failed")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	base := filepath.Base(path)
	dst := filepath.Join(dir, base)
	if _, err := os.Stat(dst); err == nil {
		dst = filepath.Join(dir, time.Now().UTC().Format("20060102T150405.000000000-")+base)
	}
	note := dst + ".error.txt"
	content := fmt.Sprintf("failed at %s\nfile: %s\nerror: %v\n", time.Now().UTC().Format(time.RFC3339), base, cause)
	if err := os.WriteFile(note, []byte(content), 0o600); err != nil {
		return err
	}
	if err := os.Rename(path, dst); err != nil {
		os.Remove(note)
		return err
	}
	return nil
}
