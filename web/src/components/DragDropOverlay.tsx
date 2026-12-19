import { useEffect, useState } from 'react';
import { FileUp } from 'lucide-react';

/** Window-level file drag detection with enter/leave depth tracking. */
export function useGlobalFileDrop(onFile: (file: File) => void): boolean {
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e) || e.defaultPrevented) return;
      depth += 1;
      setDragging(true);
    };
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e) || e.defaultPrevented) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = 0;
      setDragging(false);
      // A dropzone that already handled the drop prevents the global modal.
      if (e.defaultPrevented) return;
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (file) onFile(file);
    };

    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [onFile]);

  return dragging;
}

export function DragDropOverlay({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <div className="anim-fade pointer-events-none fixed inset-0 z-[130] flex items-center justify-center bg-canvas/70 p-8 backdrop-blur-sm">
      <div className="flex w-full max-w-xl flex-col items-center gap-4 rounded-3xl border-2 border-dashed border-emerald/45 bg-[#0B1117]/90 px-10 py-16 text-center shadow-[0_0_120px_-30px_rgba(16,185,129,0.45)]">
        <span className="grid h-16 w-16 place-items-center rounded-2xl bg-emerald/12 text-emerald">
          <FileUp size={26} />
        </span>
        <div>
          <p className="text-[19px] font-semibold tracking-[-0.02em] text-ink">Drop to ingest</p>
          <p className="mt-1 text-[12.5px] text-muted">
            Release your <span className="mono text-dim">.db</span> or <span className="mono text-dim">.db.gz</span> snapshot
            anywhere to open the uploader.
          </p>
        </div>
      </div>
    </div>
  );
}
