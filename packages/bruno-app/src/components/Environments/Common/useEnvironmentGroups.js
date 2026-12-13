import { useCallback, useEffect, useState } from 'react';

/**
 * Load the (optional) explicit environment-group hierarchy for a collection.
 *
 * Groups are stored by the main process in `<collection>/environments/.bruno-groups.json`
 * as `{ groups: [[...segments]], assignments: { envName: [...segments] } }`. They let the
 * UI keep empty branches around while the flat environment files only carry leaf names.
 *
 * The header selector and the settings page are separate components that both consume this
 * hook. When the settings page saves, it broadcasts `bruno:env-groups-updated` so the other
 * consumer (e.g. the header dropdown) refetches instead of showing a stale, flat list.
 */
const ENV_GROUPS_UPDATED_EVENT = 'bruno:env-groups-updated';

const useEnvironmentGroups = (collectionPathname) => {
  const [groups, setGroups] = useState([]);
  const [assignments, setAssignments] = useState({});

  const load = useCallback(async () => {
    if (!collectionPathname) {
      setGroups([]);
      setAssignments({});
      return;
    }
    try {
      const result = await window.ipcRenderer?.invoke('renderer:get-env-groups', collectionPathname);
      if (result) {
        if (Array.isArray(result.groups)) {
          setGroups(result.groups);
        }
        if (result.assignments && typeof result.assignments === 'object' && !Array.isArray(result.assignments)) {
          setAssignments(result.assignments);
        }
      }
    } catch (e) {
      // ignore: groups are optional, fall back to name-derived tree
    }
  }, [collectionPathname]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const handler = (event) => {
      const target = event?.detail?.collectionPathname;
      if (!target || target === collectionPathname) {
        load();
      }
    };
    window.addEventListener(ENV_GROUPS_UPDATED_EVENT, handler);
    return () => window.removeEventListener(ENV_GROUPS_UPDATED_EVENT, handler);
  }, [load, collectionPathname]);

  return [groups, setGroups, assignments, setAssignments];
};

export const saveEnvironmentGroups = async (collectionPathname, groups, assignments = {}) => {
  try {
    const result = await window.ipcRenderer.invoke('renderer:save-env-groups', collectionPathname, groups, assignments);
    if (!result || result.success !== false) {
      // Notify other consumers (header dropdown / settings page) to refetch.
      window.dispatchEvent(new CustomEvent(ENV_GROUPS_UPDATED_EVENT, { detail: { collectionPathname } }));
    }
    return result;
  } catch (error) {
    return { success: false, error: error.message };
  }
};

export default useEnvironmentGroups;
