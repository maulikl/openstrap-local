package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"sync"
	"syscall"
	"time"

	"openstrap-local/internal/analytics"
	"openstrap-local/internal/api"
	"openstrap-local/internal/ingest"
	"openstrap-local/internal/store"
)

// version is overridable at build time with -ldflags "-X main.version=...".
var version = "0.2.0"

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func main() {
	dataDir := env("DATA_DIR", "/data")
	staticDir := env("STATIC_DIR", "/app/web/dist")
	addr := env("ADDR", ":8080")
	pollEvery := 15 * time.Second
	if v := os.Getenv("INBOX_POLL"); v != "" {
		if d, err := time.ParseDuration(v); err != nil {
			log.Printf("warning: invalid INBOX_POLL %q: %v; falling back to 15s", v, err)
		} else if d <= 0 {
			log.Printf("warning: INBOX_POLL %q must be positive; falling back to 15s", v)
		} else {
			pollEvery = d
		}
	}
	for _, d := range []string{dataDir, filepath.Join(dataDir, "inbox"), filepath.Join(dataDir, "snapshots"), filepath.Join(dataDir, "tmp")} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			log.Fatalf("create %s: %v", d, err)
		}
	}
	st, err := store.Open(filepath.Join(dataDir, "meta.sqlite"))
	if err != nil {
		log.Fatalf("open meta.sqlite: %v", err)
	}
	defer st.Close()
	eng, err := analytics.Open(dataDir)
	if err != nil {
		log.Fatalf("open duckdb: %v", err)
	}
	defer eng.Close()
	watcherCtx, cancelWatcher := context.WithCancel(context.Background())
	defer cancelWatcher()
	if err := eng.RefreshMeta(watcherCtx, st); err != nil {
		log.Printf("initial meta refresh: %v", err)
	}
	ing := ingest.New(dataDir, st, eng)
	if err := ing.EnsureDirs(); err != nil {
		log.Fatalf("create data dirs: %v", err)
	}
	watcher := ingest.NewWatcher(ing, pollEvery)
	var watcherWG sync.WaitGroup
	watcherWG.Add(1)
	go func() {
		defer watcherWG.Done()
		watcher.Run(watcherCtx)
	}()
	srv := api.New(st, eng, ing, watcher, dataDir, staticDir, version)
	httpServer := &http.Server{
		Addr:              addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 30 * time.Second,
		IdleTimeout:       120 * time.Second,
	}
	go func() {
		log.Printf("OpenStrap Local %s listening on %s (data=%s static=%s)", version, addr, dataDir, staticDir)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("http server: %v", err)
		}
	}()
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	_ = httpServer.Shutdown(shutdownCtx)
	cancel()
	// Stop the inbox watcher and wait for any in-flight poll before closing the
	// stores (deferred closes run after main returns).
	cancelWatcher()
	watcherWG.Wait()
	log.Printf("shutdown complete")
}
