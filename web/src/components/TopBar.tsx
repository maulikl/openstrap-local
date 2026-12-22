import { Menu, UploadCloud } from 'lucide-react';
import { routeMeta, type Route } from '../lib/routes';
import { useHealth, useStatus } from '../lib/hooks';
import { Button } from './ui';

export function TopBar({
  route,
  onOpenMobile,
  onUpload,
}: {
  route: Route;
  onOpenMobile: () => void;
  onUpload: () => void;
}) {
  const meta = routeMeta(route);
  const statusQuery = useStatus();
  const healthQuery = useHealth();
  const status = statusQuery.data;
  const health = healthQuery.data;
  const offline = statusQuery.isError || healthQuery.isError;
  const loading = !offline && !status && !health && (statusQuery.isLoading || healthQuery.isLoading);
  const hasData = !offline && (status?.hasData ?? health?.hasData ?? false);
  const promoteUpload = route === 'data' || (!loading && !offline && !hasData);

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-canvas/80 backdrop-blur-xl">
      <div className="flex h-[64px] items-center gap-3 px-4 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={onOpenMobile}
          className="ring-focus grid h-8 w-8 place-items-center rounded-lg border border-line bg-raised text-muted lg:hidden"
          aria-label="Open navigation"
        >
          <Menu size={16} />
        </button>

        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[19px] font-semibold leading-tight tracking-tight text-ink sm:text-[20px]">
            {meta.title}
          </h1>
          <p className="mt-0.5 truncate text-[12px] leading-tight text-muted sm:text-[12.5px]">{meta.subtitle}</p>
        </div>

        <div className="flex items-center gap-2">
          {offline ? (
            <span className="hidden text-[12px] font-medium text-rose sm:inline">Backend offline</span>
          ) : null}

          <Button
            variant={promoteUpload ? 'primary' : 'secondary'}
            size="sm"
            icon={<UploadCloud size={13} />}
            onClick={onUpload}
            className="shrink-0"
            title="Upload database (u)"
          >
            Add data
          </Button>
        </div>
      </div>
    </header>
  );
}
