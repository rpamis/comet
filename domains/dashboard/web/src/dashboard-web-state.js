import { t } from './dashboard-i18n.js';
export function nativeDashboardTabTotal(snapshot, tab) {
  if (!snapshot || snapshot.nativeError) return undefined;
  // The collector omits the projection when no workspace has configured Native.
  if (!snapshot.native) return 0;
  if (tab === 'active') return snapshot.native.activeChangeCount ?? 0;
  if (tab === 'archived') return snapshot.native.archivedChangeCount ?? 0;
  return snapshot.native.totalChangeCount ?? 0;
}

export function dashboardChangeKey(change) {
  return change.locator ?? change.id;
}

export function refreshDashboardPage(existing, fresh) {
  if (!existing) return fresh;

  const existingHead = existing.items.slice(0, fresh.items.length).map(dashboardChangeKey);
  const freshIds = fresh.items.map(dashboardChangeKey);
  if (existing.total !== fresh.total || existingHead.length !== freshIds.length) return fresh;
  if (!existingHead.every((id, index) => id === freshIds[index])) return fresh;

  const freshById = new Map(fresh.items.map((item) => [dashboardChangeKey(item), item]));
  return {
    ...existing,
    items: existing.items.map((item) => freshById.get(dashboardChangeKey(item)) ?? item),
  };
}

export function nativeDashboardChangeKey(change) {
  return change.locator ?? `${change.status}:${change.archiveName ?? ''}:${change.name}`;
}

export function refreshNativeDashboardPage(existing, fresh) {
  if (!existing) return fresh;

  const existingHead = existing.items.slice(0, fresh.items.length).map(nativeDashboardChangeKey);
  const freshKeys = fresh.items.map(nativeDashboardChangeKey);
  if (existing.total !== fresh.total || existingHead.length !== freshKeys.length) return fresh;
  if (!existingHead.every((key, index) => key === freshKeys[index])) return fresh;

  const freshByKey = new Map(fresh.items.map((item) => [nativeDashboardChangeKey(item), item]));
  return {
    ...existing,
    items: existing.items.map((item) => freshByKey.get(nativeDashboardChangeKey(item)) ?? item),
  };
}

export function isStaleNativeDashboardCursorError(error) {
  return error instanceof Error && error.message === 'Stale Native Dashboard change cursor';
}

export async function dashboardResponseError(response) {
  try {
    const payload = await response.json();
    if (typeof payload?.error === 'string' && payload.error.trim()) {
      const pluginId = typeof payload.pluginId === 'string' ? payload.pluginId.trim() : '';
      const message = pluginId ? t('插件 {0}：{1}', [pluginId, payload.error]) : payload.error;
      const error = new Error(message);
      error.status = response.status;
      if (typeof payload.code === 'string') error.code = payload.code;
      if (pluginId) error.pluginId = pluginId;
      return error;
    }
  } catch {
    // Fall back to the HTTP status when the server did not return its JSON error envelope.
  }
  return new Error(`HTTP ${response.status}`);
}

export function shouldAutoLoadDashboardDetail({
  detailLoading,
  selectedId,
  selectedDetailId,
  visibleIds,
  failedDetailId,
}) {
  if (detailLoading || !selectedId || failedDetailId === selectedId) return false;
  return !(selectedDetailId === selectedId && visibleIds.includes(selectedId));
}

export function shouldShowDashboardDetailLoading({
  detailLoading,
  selectedId,
  selectedDetailId,
  failedDetailId,
}) {
  if (failedDetailId && failedDetailId === selectedId) return false;
  return detailLoading || Boolean(selectedId && !selectedDetailId);
}
