import { t as __t } from 'i18n/t';
import { useState, useEffect } from 'react';
import { useDispatch } from 'react-redux';
import toast from 'react-hot-toast';
import { IconLoader2 } from '@tabler/icons';
import Portal from 'components/Portal';
import Modal from 'components/Modal';
import Button from 'ui/Button';
import TextInput from 'ui/TextInput';
import EndpointPickerModal from './EndpointPickerModal';
import TargetFolderPickerModal from './TargetFolderPickerModal';
import { uuid } from 'utils/common';
import { withTimeout } from 'utils/common/withTimeout';
import { brunoConfigUpdateEvent } from 'providers/ReduxStore/slices/collections';

// Whole "save and sync" flow (scan -> compare -> apply) must finish in this window,
// matching the hard budget of the main-process job that does the same work.
const SYNC_TIMEOUT_MS = 180000;

const splitLines = (text) =>
  (text || '')
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter(Boolean);

/**
 * ProjectSyncModal
 *
 * Binds a collection to a local source project and immediately regenerates the
 * collection's OpenAPI spec by scanning Spring controllers, then applies the
 * result through Bruno's built-in OpenAPI sync (compare + apply).
 *
 * Binding is persisted in `<collection>/bruno-sync.json` so later syncs only
 * need the "Sync from project" menu item.
 *
 * Endpoint picker: "Scan endpoints" asks the generator (`list`) for the
 * controller/endpoint catalogue, then the user can tick whole controllers or
 * individual endpoints. The selection is stored in bruno-sync.json as
 * `classes` (whole controllers) and `methods` (individually selected endpoints,
 * keyed `"GET /api/users/{id}"`). Empty selection = import everything.
 */
const ProjectSyncModal = ({ collection, onClose }) => {
  const dispatch = useDispatch();
  const [projectPath, setProjectPath] = useState('');
  const [srcText, setSrcText] = useState('');
  const [includeText, setIncludeText] = useState('');
  const [serverUrl, setServerUrl] = useState('');
  const [title, setTitle] = useState('');
  const [targetFolder, setTargetFolder] = useState('');
  const [resetStructure, setResetStructure] = useState(false);
  const [deleteRemoved, setDeleteRemoved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveElapsedSec, setSaveElapsedSec] = useState(0);
  const [error, setError] = useState('');

  // Endpoint picker state
  const [discovery, setDiscovery] = useState(null); // { controllers: [...] } | null
  const [selectedClasses, setSelectedClasses] = useState([]); // qualifiedName[]
  const [selectedMethods, setSelectedMethods] = useState([]); // endpoint key[]
  const [pickerOpen, setPickerOpen] = useState(false);
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [tags, setTags] = useState([]); // preserve CLI-set tag filters across resave

  const doScan = async ({ projectPath: pp, srcText: st, includeText: it }) => {
    const res = await window.ipcRenderer.invoke('renderer:list-project-endpoints', {
      collectionPath: collection.pathname,
      projectPath: (pp || '').trim(),
      src: splitLines(st || ''),
      include: splitLines(it)
    });
    if (res?.error) {
      return { error: res.error };
    }
    const controllers = res.controllers || [];
    setDiscovery({ controllers });
    return { controllers };
  };

  const applySelection = (controllers, classesArr, methodsArr) => {
    const validClasses = [];
    for (const sel of classesArr || []) {
      const hit = controllers.find((c) => c.qualifiedName === sel || c.simpleName === sel);
      if (hit && !validClasses.includes(hit.qualifiedName)) {
        validClasses.push(hit.qualifiedName);
      }
    }
    const validKeys = new Set();
    controllers.forEach((c) => (c.endpoints || []).forEach((e) => validKeys.add(e.key)));
    const validMethods = (methodsArr || []).filter((k) => validKeys.has(k));
    setSelectedClasses(validClasses);
    setSelectedMethods(validMethods);
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await window.ipcRenderer.invoke('renderer:get-project-binding', {
          collectionPath: collection.pathname
        });
        if (cancelled) {
          return;
        }
        const binding = res?.binding;
        if (binding) {
          const bp = binding.project || '';
          const bSrc = Array.isArray(binding.src) && binding.src.length ? binding.src.join('\n') : '';
          const bInc = Array.isArray(binding.include) && binding.include.length ? binding.include.join('\n') : '';
          setProjectPath(bp);
          setSrcText(bSrc);
          setIncludeText(bInc);
          setServerUrl(binding.serverUrl || '');
          setTitle(binding.title || '');
          setTargetFolder(binding.target || '');
          setTags(Array.isArray(binding.tags) ? binding.tags : []);

          const hasSelection =
            (Array.isArray(binding.classes) && binding.classes.length > 0) ||
            (Array.isArray(binding.methods) && binding.methods.length > 0) ||
            (Array.isArray(binding.tags) && binding.tags.length > 0);
          if (hasSelection) {
            // Restore the saved selection: scan once, then tick the saved boxes.
            const r = await doScan({ projectPath: bp, srcText: bSrc, includeText: bInc });
            if (!cancelled && r.controllers) {
              applySelection(r.controllers, binding.classes || [], binding.methods || []);
            }
          }
        }
      } catch (e) {
        if (!cancelled) {
          setError(e.message || String(e));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [collection.pathname]);

  const handleBrowse = async () => {
    try {
      const res = await window.ipcRenderer.invoke('renderer:browse-directory');
      // The IPC returns a plain absolute path string, or false when cancelled.
      const dir = typeof res === 'string' ? res : (res?.directoryPath || res?.path || res?.filePath);
      if (dir && typeof dir === 'string') {
        handleProjectPathChange(dir);
      }
    } catch (e) {
      // user cancelled or dialog unavailable
    }
  };

  const handleProjectPathChange = (value) => {
    setProjectPath(value);
    setDiscovery(null);
    setSelectedClasses([]);
    setSelectedMethods([]);
    setScanError('');
  };

  const handleSrcChange = (value) => {
    setSrcText(value);
    setDiscovery(null);
    setSelectedClasses([]);
    setSelectedMethods([]);
    setScanError('');
  };

  const handleScan = async () => {
    if (scanning) {
      return;
    }
    if (!projectPath.trim()) {
      setScanError(__t('Project path is required'));
      return;
    }
    setScanning(true);
    setScanError('');
    try {
      const r = await doScan({ projectPath, srcText, includeText });
      if (r.error) {
        setScanError(r.error);
        return null;
      }
      // The picker owns the selection draft; this only reports what was found.
      return r;
    } catch (e) {
      setScanError(e.message || String(e));
      return null;
    } finally {
      setScanning(false);
    }
  };

  const endpointsOf = (c) => c.endpoints || [];
  const isEndpointSelected = (c, e) =>
    selectedClasses.includes(c.qualifiedName) || selectedMethods.includes(e.key);
  // Turn the checkbox state into the bruno-sync.json payload. If everything is
  // selected we send empty arrays (means "no restriction" → also future-proof
  // when new controllers are added to the project).
  const computeSelectionPayload = () => {
    const controllers = discovery?.controllers || [];
    const coveredEverywhere = controllers.every((c) =>
      endpointsOf(c).every((e) => isEndpointSelected(c, e))
    );
    if (!discovery || coveredEverywhere) {
      return { classes: [], methods: [] };
    }
    const classes = [];
    const methods = [];
    for (const c of controllers) {
      const eps = endpointsOf(c);
      if (eps.length === 0) {
        continue;
      }
      const selected = eps.filter((e) => isEndpointSelected(c, e));
      if (selected.length === 0) {
        continue;
      }
      if (selected.length === eps.length) {
        classes.push(c.qualifiedName);
      } else {
        selected.forEach((e) => methods.push(e.key));
      }
    }
    return { classes, methods };
  };

  const handleSubmit = async () => {
    if (saving) {
      return;
    }
    if (!projectPath.trim()) {
      setError(__t('Project path is required'));
      return;
    }
    const jobId = uuid();
    const startedAt = Date.now();
    // Shared budget for the three steps: they must all fit in SYNC_TIMEOUT_MS.
    const remaining = () => Math.max(SYNC_TIMEOUT_MS - (Date.now() - startedAt), 0);
    const timeoutError = (step) =>
      new Error(
        __t('Sync timed out: {step} did not finish within {seconds}s')
          .replace('{step}', step)
          .replace('{seconds}', String(Math.round(SYNC_TIMEOUT_MS / 1000)))
      );

    setSaving(true);
    setSaveElapsedSec(0);
    setError('');
    const ticker = setInterval(() => {
      setSaveElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    const toastId = toast.loading(__t('Scanning controllers and syncing…'));
    let cancelled = false;
    try {
      const src = splitLines(srcText);
      const include = splitLines(includeText);
      const selection = computeSelectionPayload();

      const res = await withTimeout(
        window.ipcRenderer.invoke('renderer:bind-and-sync-from-project', {
          collectionPath: collection.pathname,
          projectPath: projectPath.trim(),
          src,
          include,
          classes: selection.classes,
          methods: selection.methods,
          tags,
          serverUrl: serverUrl.trim() || undefined,
          title: title.trim() || undefined,
          targetFolder: targetFolder.trim() || undefined,
          pruneRemoved: deleteRemoved,
          jobId
        }),
        remaining(),
        timeoutError(__t('Scanning the project'))
      );

      if (res?.cancelled) {
        throw new Error(res.error || __t('Sync cancelled'));
      }

      if (!res?.success) {
        const message = res?.message || res?.error || __t('Sync from project failed');
        setError(message);
        toast.error(String(message).slice(0, 300), { id: toastId });
        return;
      }

      if (res.brunoConfig) {
        dispatch(brunoConfigUpdateEvent({ collectionUid: collection.uid, brunoConfig: res.brunoConfig }));
      }

      const comparison = await withTimeout(
        window.ipcRenderer.invoke('renderer:compare-openapi-specs', {
          collectionUid: collection.uid,
          collectionPath: collection.pathname,
          sourceUrl: res.sourceUrl,
          environmentContext: {
            activeEnvironmentUid: collection.activeEnvironmentUid,
            environments: collection.environments,
            runtimeVariables: collection.runtimeVariables,
            globalEnvironmentVariables: collection.globalEnvironmentVariables
          },
          jobId
        }),
        remaining(),
        timeoutError(__t('Comparing with the collection'))
      );

      if (comparison?.cancelled) {
        throw new Error(comparison.error || __t('Sync cancelled'));
      }

      if (comparison?.error) {
        setError(comparison.error);
        toast.error(String(comparison.error).slice(0, 300), { id: toastId });
        return;
      }

      const applied = await withTimeout(
        window.ipcRenderer.invoke('renderer:apply-openapi-sync', {
          collectionUid: collection.uid,
          collectionPath: collection.pathname,
          addNewRequests: true,
          removeDeletedRequests: false,
          diff: { ...comparison, removed: [] },
          localOnlyToRemove: [],
          driftedToReset: [],
          mode: resetStructure ? 'reset' : 'sync',
          endpointDecisions: {},
          preserveValues: true,
          targetFolder: targetFolder.trim() || undefined,
          jobId
        }),
        remaining(),
        timeoutError(__t('Writing the requests'))
      );

      if (applied?.cancelled) {
        const cancelledError = new Error(applied.error || __t('Sync cancelled'));
        cancelledError.rolledBack = Boolean(applied.rolledBack);
        throw cancelledError;
      }

      const added = comparison?.added?.length || 0;
      const modified = comparison?.modified?.length || 0;
      const removedCount = Array.isArray(res.deleted) ? res.deleted.length : 0;
      // Requests the spec no longer has but that are still in the collection
      // (the delete option was off): surface them instead of dropping them silently.
      const droppedFromSpec = comparison?.removed?.length || 0;
      const keptNote = droppedFromSpec > 0 && !deleteRemoved
        ? ` · ${__t('Removed from the spec: {count}; left in the collection (tick the delete option to prune).').replace('{count}', String(droppedFromSpec))}`
        : '';
      toast.success(
        `${__t('Synced from project')} (+${added} / ~${modified}${removedCount ? ' / -' + removedCount : ''})${keptNote}`,
        { id: toastId }
      );
      onClose(true);
    } catch (e) {
      cancelled = true;
      // Stop whatever the main process is still doing for this job.
      try {
        await window.ipcRenderer.invoke('renderer:cancel-project-sync', { jobId });
      } catch (cancelError) {
        // The job may already be gone; the error below is what matters.
      }
      const rawMessage = e.message || String(e);
      const message = e.rolledBack ? `${rawMessage} — ${__t('Changes written in this run were rolled back.')}` : rawMessage;
      setError(message);
      toast.error(message.slice(0, 300), { id: toastId });
    } finally {
      clearInterval(ticker);
      if (cancelled) {
        setSaveElapsedSec(0);
      }
      setSaving(false);
    }
  };

  const controllers = discovery?.controllers || [];
  const totalEndpoints = controllers.reduce((n, c) => n + endpointsOf(c).length, 0);
  const selectedEndpoints = controllers.reduce(
    (n, c) => n + endpointsOf(c).filter((e) => isEndpointSelected(c, e)).length,
    0
  );
  const selectedControllers = controllers.filter((c) =>
    endpointsOf(c).length > 0 && endpointsOf(c).every((e) => isEndpointSelected(c, e))
  );
  // One-line summary of the current selection, shown in place of the old inline tree.
  const endpointsSummary = (() => {
    if (!discovery) {
      return __t('Not scanned yet — every endpoint will be imported.');
    }
    if (selectedEndpoints === 0) {
      return __t('Nothing selected — every endpoint will be imported. Use "Choose endpoints" to pick a subset.');
    }
    const counts = __t('Selected {selected} of {total} endpoints')
      .replace('{selected}', String(selectedEndpoints))
      .replace('{total}', String(totalEndpoints));
    const names = selectedControllers.slice(0, 3).map((c) => c.simpleName).join('、');
    const more = selectedControllers.length > 3
      ? __t(' and {count} more controllers').replace('{count}', String(selectedControllers.length - 3))
      : '';
    return names ? `${counts} · ${names}${more}` : counts;
  })();

  return (
    <Portal>
      <Modal
        size="md"
        title={__t('Sync from project')}
        confirmText={__t('Save and sync')}
        cancelText={__t('Cancel')}
        handleCancel={() => {
          if (saving) {
            return;
          }
          onClose(false);
        }}
        handleConfirm={handleSubmit}
        confirmDisabled={saving || loading}
        disableCloseOnOutsideClick
        disableEscapeKey={saving}
        hideClose={saving}
        dataTestId="project-sync-modal"
      >
        <div className="flex flex-col gap-3">
          <p className="text-xs opacity-70">
            {__t('Bind this collection to a source project. Bruno scans the Spring controllers and adds the endpoints to this collection.')}
          </p>

          <div>
            <label className="block text-xs mb-1">{__t('Project directory')}</label>
            <div className="flex gap-2 items-center">
              <div className="flex-1">
                <TextInput
                  value={projectPath}
                  onChange={(e) => handleProjectPathChange(e.target.value)}
                  placeholder="/Users/you/code/my-spring-api"
                  data-testid="project-sync-path"
                />
              </div>
              <Button type="button" color="secondary" variant="ghost" onClick={handleBrowse}>
                {__t('Browse')}
              </Button>
            </div>
          </div>

          <div>
            <label className="block text-xs mb-1">{__t('Source directories (relative to project, one per line)')}</label>
            <textarea
              className="w-full px-2 py-1 outline-none"
              rows={2}
              value={srcText}
              onChange={(e) => handleSrcChange(e.target.value)}
              data-testid="project-sync-src"
              placeholder={__t('e.g. src/main/java, or ai-api/src/main/java')}
              style={{
                backgroundColor: 'var(--color-bg-input)',
                color: 'var(--color-text)',
                border: '1px solid var(--color-border)',
                borderRadius: '4px',
                resize: 'vertical'
              }}
            />
            <div className="text-xs opacity-60 mt-1">
              {__t("Leave empty to auto-detect each module's src/main/java")}
            </div>
          </div>

          <div
            className="flex items-center justify-between gap-2 p-2"
            style={{ border: '1px solid var(--color-border)', borderRadius: '4px' }}
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold">{__t('Endpoints to import')}</div>
              <div className="text-xs opacity-60 truncate" data-testid="project-sync-endpoints-summary">
                {endpointsSummary}
              </div>
            </div>
            <Button
              type="button"
              color="secondary"
              variant="ghost"
              onClick={() => setPickerOpen(true)}
              data-testid="project-sync-open-picker"
            >
              {__t('Choose endpoints')}
            </Button>
          </div>

          <div>
            <label className="block text-xs mb-1">{__t('Server URL')} ({__t('optional')})</label>
            <TextInput
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder="http://localhost:8080"
              data-testid="project-sync-server-url"
            />
          </div>

          <div
            className="flex items-center justify-between gap-2 p-2"
            style={{ border: '1px solid var(--color-border)', borderRadius: '4px' }}
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold">
                {__t('Target folder')} ({__t('optional')})
              </div>
              <div className="text-xs opacity-60 truncate" data-testid="project-sync-target-summary">
                {targetFolder.trim() ? targetFolder.trim() : __t('Collection root')}
              </div>
            </div>
            <Button
              type="button"
              color="secondary"
              variant="ghost"
              onClick={() => setFolderPickerOpen(true)}
              data-testid="project-sync-open-folder-picker"
            >
              {__t('Choose folder')}
            </Button>
          </div>

          <div>
            <label className="block text-xs mb-1">{__t('API title')} ({__t('optional')})</label>
            <TextInput value={title} onChange={(e) => setTitle(e.target.value)} placeholder={__t('My API')} data-testid="project-sync-title" />
          </div>

          <div className="flex flex-col gap-1">
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={resetStructure}
                onChange={(e) => setResetStructure(e.target.checked)}
                data-testid="project-sync-reset"
              />
              {__t('Reset structure from the spec (params and headers follow the spec; tests and scripts are kept)')}
            </label>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={deleteRemoved}
                onChange={(e) => setDeleteRemoved(e.target.checked)}
                data-testid="project-sync-delete"
              />
              {__t('Delete endpoints that no longer exist in the spec')}
            </label>
          </div>

          {error ? <div className="text-xs" style={{ color: 'var(--color-danger)' }}>{error}</div> : null}
        </div>
      </Modal>

      {pickerOpen && !saving ? (
        <EndpointPickerModal
          discovery={discovery}
          scanning={scanning}
          scanError={scanError}
          includeText={includeText}
          onIncludeChange={setIncludeText}
          onScan={handleScan}
          canScan={Boolean(projectPath.trim())}
          selectedClasses={selectedClasses}
          selectedMethods={selectedMethods}
          onConfirm={({ classes, methods }) => {
            setSelectedClasses(classes);
            setSelectedMethods(methods);
            setPickerOpen(false);
          }}
          onClose={() => setPickerOpen(false)}
        />
      ) : null}

      {folderPickerOpen && !saving ? (
        <TargetFolderPickerModal
          items={collection.items}
          collectionPath={collection.pathname}
          value={targetFolder}
          onConfirm={(folder) => {
            setTargetFolder(folder || '');
            setFolderPickerOpen(false);
          }}
          onClose={() => setFolderPickerOpen(false)}
        />
      ) : null}

      {saving ? (
        <div
          className="fixed inset-0 flex items-center justify-center"
          style={{ zIndex: 40, backgroundColor: 'rgba(0, 0, 0, 0.45)' }}
          role="alertdialog"
          aria-busy="true"
          aria-label={__t('Saving and syncing…')}
          data-testid="project-sync-saving"
        >
          <div
            className="flex flex-col items-center gap-2"
            style={{
              backgroundColor: 'var(--color-bg-primary, #fff)',
              border: '1px solid var(--color-border)',
              borderRadius: 8,
              padding: '24px 32px',
              minWidth: 320,
              boxShadow: '0 8px 32px rgba(0, 0, 0, 0.24)'
            }}
          >
            <IconLoader2 className="animate-spin" size={28} strokeWidth={1.5} />
            <div className="text-sm font-semibold">{__t('Saving and syncing…')}</div>
            <div className="text-xs opacity-70" data-testid="project-sync-saving-elapsed">
              {__t('Elapsed {elapsed}s / limit {limit}s')
                .replace('{elapsed}', String(saveElapsedSec))
                .replace('{limit}', String(Math.round(SYNC_TIMEOUT_MS / 1000)))}
            </div>
            <div className="text-xs opacity-60 text-center" style={{ maxWidth: 280 }}>
              {__t('Large projects take a while; this closes automatically when finished.')}
            </div>
          </div>
        </div>
      ) : null}
    </Portal>
  );
};

export default ProjectSyncModal;
