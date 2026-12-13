import { t as __t } from 'i18n/t';
import React, { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import usePrevious from 'hooks/usePrevious';
import useOnClickOutside from 'hooks/useOnClickOutside';
import useDebounce from 'hooks/useDebounce';
import { EnvironmentSelectionProvider } from 'hooks/useEnvironmentSelection';
import EnvironmentDetails from './EnvironmentDetails';
import { IconDownload, IconUpload, IconSearch, IconPlus, IconCheck, IconX, IconFileAlert, IconChevronRight, IconChevronDown, IconFolderPlus, IconFilePlus, IconPencil, IconTrash } from '@tabler/icons';
import Button from 'ui/Button';
import StyledWrapper from './StyledWrapper';
import ConfirmSwitchEnv from 'components/WorkspaceHome/WorkspaceEnvironments/EnvironmentList/ConfirmSwitchEnv';
import ImportEnvironmentModal from 'components/Environments/Common/ImportEnvironmentModal';
import CollapsibleSection from 'components/Environments/CollapsibleSection';
import DotEnvFileEditor from 'components/Environments/DotEnvFileEditor';
import DotEnvFileDetails from 'components/Environments/DotEnvFileDetails';
import ColorBadge from 'components/ColorBadge';
import CopyEnvironment from '../CopyEnvironment';
import DeleteCollectionEnvironments from '../DeleteCollectionEnvironments';
import ExportEnvironmentModal from 'components/Environments/Common/ExportEnvironmentModal';
import ContextMenu from 'ui/ContextMenu';
import RowActionsMenu from 'components/Environments/Common/EnvironmentSelection/RowActionsMenu';
import useEnvironmentActions from 'components/Environments/Common/EnvironmentSelection/useEnvironmentActions';
import buildEnvironmentMenuItems from 'components/Environments/Common/EnvironmentSelection/buildEnvironmentMenuItems';
import useEnvironmentListSelection from 'components/Environments/Common/EnvironmentSelection/useEnvironmentListSelection';
import useEnvironmentShortcuts from 'components/Environments/Common/EnvironmentSelection/useEnvironmentShortcuts';
import { isEqual } from 'lodash';
import { useDispatch, useSelector } from 'react-redux';
import {
  addEnvironment,
  renameEnvironment,
  selectEnvironment,
  saveDotEnvVariables,
  saveDotEnvRaw,
  createDotEnvFile,
  deleteDotEnvFile
} from 'providers/ReduxStore/slices/collections/actions';
import { setEnvironmentsDraft, clearEnvironmentsDraft } from 'providers/ReduxStore/slices/collections';
import { setEnvVarSearchQuery, setEnvVarSearchExpanded } from 'providers/ReduxStore/slices/app';
import { validateName, validateNameError } from 'utils/common/regex';
import toast from 'react-hot-toast';
import classnames from 'classnames';
import {
  buildEnvironmentTree,
  filterEnvironmentTree,
  flattenEnvironmentTree,
  collectGroupKeys,
  ancestorsOfEnvName,
  splitEnvName,
  normalizeGroupPath,
  pathStartsWith,
  subtreeHasEnvironments,
  collectSubtreeEnvironments
} from 'utils/environment-tree';
import useEnvironmentGroups, { saveEnvironmentGroups } from 'components/Environments/Common/useEnvironmentGroups';

const EMPTY_ARRAY = [];
const MAX_LEVELS = 3;

const arraysEqual = (a = [], b = []) => a.length === b.length && a.every((value, index) => value === b[index]);

const EnvironmentList = ({
  environments,
  activeEnvironmentUid,
  selectedEnvironment,
  setSelectedEnvironment,
  isModified,
  setIsModified,
  collection,
  setShowExportModal
}) => {
  const dispatch = useDispatch();
  const activeTabUid = useSelector((state) => state.tabs.activeTabUid);
  const activeEnvTab = useSelector((state) => state.tabs.tabs.find((t) => t.uid === activeTabUid)?.tabState?.environment?.tab) || 'variables';
  const envSearchQuery = useSelector((state) => state.app.envVarSearch?.collection?.[activeEnvTab]?.query ?? '');
  const isEnvSearchExpanded = useSelector((state) => state.app.envVarSearch?.collection?.[activeEnvTab]?.expanded ?? false);
  const setEnvSearchQuery = (q) => dispatch(setEnvVarSearchQuery({ context: 'collection', tab: activeEnvTab, query: q }));
  const setIsEnvSearchExpanded = (v) => dispatch(setEnvVarSearchExpanded({ context: 'collection', tab: activeEnvTab, expanded: v }));

  const [openImportModal, setOpenImportModal] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [createRowError, setCreateRowError] = useState('');
  const envListSearchInputRef = useRef(null);
  const [isCreatingInline, setIsCreatingInline] = useState(false);
  const [renamingEnvUid, setRenamingEnvUid] = useState(null);
  const [newEnvName, setNewEnvName] = useState('');
  const [envNameError, setEnvNameError] = useState('');
  const inputRef = useRef(null);
  const renameContainerRef = useRef(null);
  const createContainerRef = useRef(null);

  const [switchEnvConfirmClose, setSwitchEnvConfirmClose] = useState(false);
  const [originalEnvironmentVariables, setOriginalEnvironmentVariables] = useState([]);
  const [environmentsExpanded, setEnvironmentsExpanded] = useState(true);
  const [renamingGroupKey, setRenamingGroupKey] = useState(null);
  const [groupNameInput, setGroupNameInput] = useState('');
  const [groupNameError, setGroupNameError] = useState('');
  const [creatingGroupUnder, setCreatingGroupUnder] = useState(null); // null | { parentPath: [] }
  const [newGroupLabel, setNewGroupLabel] = useState('');
  const [newGroupError, setNewGroupError] = useState('');
  const [creatingEnvUnder, setCreatingEnvUnder] = useState(null); // null | { parentPath: [] }
  const [newEnvLabel, setNewEnvLabel] = useState('');
  const [newEnvLabelError, setNewEnvLabelError] = useState('');
  const groupCreateRef = useRef(null);
  const envCreateRef = useRef(null);
  const [dotEnvExpanded, setDotEnvExpanded] = useState(false);
  const [activeView, setActiveView] = useState('environment');
  const [isDotEnvModified, setIsDotEnvModified] = useState(false);
  const [dotEnvViewMode, setDotEnvViewMode] = useState('table');
  const [selectedDotEnvFile, setSelectedDotEnvFile] = useState(null);
  const [isCreatingDotEnvInline, setIsCreatingDotEnvInline] = useState(false);
  const [newDotEnvName, setNewDotEnvName] = useState('.env');
  const [dotEnvNameError, setDotEnvNameError] = useState('');
  const dotEnvInputRef = useRef(null);
  const dotEnvCreateContainerRef = useRef(null);

  const debouncedEnvSearchQuery = useDebounce(envSearchQuery, 300);
  const envSearchInputRef = useRef(null);

  const dotEnvFiles = useSelector((state) => {
    const coll = state.collections.collections.find((c) => c.uid === collection?.uid);
    return coll?.dotEnvFiles || EMPTY_ARRAY;
  });

  const envUids = environments ? environments.map((env) => env.uid) : [];
  const prevEnvUids = usePrevious(envUids);

  const environmentsDraftUid = collection?.environmentsDraft?.environmentUid;

  const handleDotEnvModifiedChange = useCallback((modified) => {
    setIsDotEnvModified(modified);
    if (modified) {
      dispatch(setEnvironmentsDraft({
        collectionUid: collection.uid,
        environmentUid: `dotenv:${selectedDotEnvFile}`,
        variables: []
      }));
    } else if (environmentsDraftUid?.startsWith('dotenv:')) {
      dispatch(clearEnvironmentsDraft({ collectionUid: collection.uid }));
    }
  }, [dispatch, collection.uid, selectedDotEnvFile, environmentsDraftUid]);

  useEffect(() => {
    if (dotEnvFiles.length === 0) {
      setSelectedDotEnvFile(null);
      setActiveView('environment');
      handleDotEnvModifiedChange(false);
      return;
    }

    const fileExists = dotEnvFiles.some((f) => f.filename === selectedDotEnvFile);
    if (!selectedDotEnvFile || !fileExists) {
      setSelectedDotEnvFile(dotEnvFiles[0].filename);
    }
  }, [dotEnvFiles]);

  useEffect(() => {
    if (!environments?.length) {
      setSelectedEnvironment(null);
      setOriginalEnvironmentVariables([]);
      return;
    }

    if (selectedEnvironment) {
      let _selectedEnvironment = environments?.find((env) => env?.uid === selectedEnvironment?.uid);

      if (!_selectedEnvironment) {
        _selectedEnvironment = environments?.find((env) => env?.name === selectedEnvironment?.name);
      }

      if (!_selectedEnvironment) {
        _selectedEnvironment = environments?.find((env) => env.uid === activeEnvironmentUid) || environments?.[0];
      }

      const hasSelectedEnvironmentChanged = !isEqual(selectedEnvironment, _selectedEnvironment);
      if (hasSelectedEnvironmentChanged || selectedEnvironment.uid !== _selectedEnvironment?.uid) {
        setSelectedEnvironment(_selectedEnvironment);
      }
      setOriginalEnvironmentVariables(_selectedEnvironment?.variables || []);
      return;
    }

    const environment = environments?.find((env) => env.uid === activeEnvironmentUid) || environments?.[0];

    setSelectedEnvironment(environment);
    setOriginalEnvironmentVariables(environment?.variables || []);
  }, [environments, activeEnvironmentUid, selectedEnvironment]);

  useEffect(() => {
    if (prevEnvUids && prevEnvUids.length && envUids.length > prevEnvUids.length) {
      const newEnv = environments.find((env) => !prevEnvUids.includes(env.uid));
      if (newEnv) {
        setSelectedEnvironment(newEnv);
      }
    }

    if (prevEnvUids && prevEnvUids.length && envUids.length < prevEnvUids.length) {
      setSelectedEnvironment(environments && environments.length ? environments[0] : null);
    }
  }, [envUids, environments, prevEnvUids]);

  const handleEnvironmentClick = (env) => {
    if (activeView === 'dotenv' && isDotEnvModified) {
      setSwitchEnvConfirmClose(true);
      return;
    }
    if (!isModified) {
      setSelectedEnvironment(env);
      setActiveView('environment');
      setEnvironmentsExpanded(true);
    } else {
      setSwitchEnvConfirmClose(true);
    }
  };

  const handleDotEnvClick = (filename) => {
    if (isModified) {
      setSwitchEnvConfirmClose(true);
      return;
    }
    if (activeView === 'dotenv' && isDotEnvModified && selectedDotEnvFile !== filename) {
      setSwitchEnvConfirmClose(true);
      return;
    }
    setSelectedDotEnvFile(filename);
    setActiveView('dotenv');
    setDotEnvExpanded(true);
  };

  const handleEnvironmentDoubleClick = (env) => {
    setRenamingEnvUid(env.uid);
    setNewEnvName(env.name);
    setEnvNameError('');
    setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 50);
  };

  const handleActivateEnvironment = useCallback((e, env) => {
    e.stopPropagation();
    dispatch(selectEnvironment(env.uid, collection.uid))
      .then(() => {
        toast.success(`Environment "${env.name}" activated`);
      })
      .catch(() => {
        toast.error(__t("Failed to activate environment"));
      });
  }, [dispatch, collection.uid]);

  const validateEnvironmentName = (name, excludeUid = null) => {
    if (!name || name.trim() === '') {
      return 'Name is required';
    }

    if (!validateName(name)) {
      return validateNameError(name);
    }

    const trimmedName = name.toLowerCase().trim();
    const isDuplicate = environments.some(
      (env) => env?.uid !== excludeUid && env?.name?.toLowerCase().trim() === trimmedName
    );
    if (isDuplicate) {
      return 'Environment already exists';
    }

    return null;
  };

  const handleCreateEnvClick = () => {
    if (!isModified && !isDotEnvModified) {
      setIsCreatingInline(true);
      setNewEnvName('');
      setEnvNameError('');
      setTimeout(() => {
        inputRef.current?.focus();
      }, 50);
    } else {
      setSwitchEnvConfirmClose(true);
    }
  };

  const handleCancelCreate = useCallback(() => {
    setIsCreatingInline(false);
    setNewEnvName('');
    setEnvNameError('');
  }, []);

  useOnClickOutside(createContainerRef, handleCancelCreate, isCreatingInline);

  const createEnvironment = (name) => {
    return dispatch(addEnvironment(name, collection.uid))
      .then((result) => {
        toast.success(__t("Environment created!"));
        return { success: true, name: (result && result.name) || name };
      })
      .catch(() => {
        toast.error(__t("An error occurred while creating the environment"));
        return false;
      });
  };

  const handleSaveNewEnv = () => {
    const error = validateEnvironmentName(newEnvName);
    if (error) {
      setEnvNameError(error);
      return;
    }
    if (envNameConflictsWithGroup(newEnvName.trim(), [])) {
      setEnvNameError(__t("This name is already used by a group"));
      return;
    }

    createEnvironment(newEnvName).then((created) => {
      if (created) {
        setIsCreatingInline(false);
        setNewEnvName('');
        setEnvNameError('');
      }
    });
  };

  const handleEnvNameChange = (e) => {
    const value = e.target.value;
    setNewEnvName(value);

    if (envNameError) {
      setEnvNameError('');
    }
  };

  const handleEnvNameKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (renamingEnvUid) {
        handleSaveRename();
      } else {
        handleSaveNewEnv();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (renamingEnvUid) {
        handleCancelRename();
      } else {
        handleCancelCreate();
      }
    }
  };

  const handleSaveRename = () => {
    const renamingEnv = environments?.find((env) => env.uid === renamingEnvUid);
    if (renamingEnv && newEnvName.trim() === renamingEnv.name) {
      setRenamingEnvUid(null);
      setNewEnvName('');
      setEnvNameError('');
      return;
    }

    const error = validateEnvironmentName(newEnvName, renamingEnvUid);
    if (error) {
      setEnvNameError(error);
      return;
    }

    dispatch(renameEnvironment(newEnvName, renamingEnvUid, collection.uid))
      .then(() => {
        // Group assignment migration is handled in the main process by
        // renderer:rename-environment, and the useEnvironmentGroups hook reloads on the
        // `bruno:env-groups-updated` event dispatched by the renameEnvironment action.
        toast.success(__t("Environment renamed!"));
        setRenamingEnvUid(null);
        setNewEnvName('');
        setEnvNameError('');
      })
      .catch(() => {
        toast.error(__t("An error occurred while renaming the environment"));
      });
  };

  const handleCancelRename = useCallback(() => {
    setRenamingEnvUid(null);
    setNewEnvName('');
    setEnvNameError('');
  }, []);

  useOnClickOutside(renameContainerRef, handleSaveRename, !!renamingEnvUid);

  const handleImportClick = () => {
    if (!isModified && !isDotEnvModified) {
      setOpenImportModal(true);
    } else {
      setSwitchEnvConfirmClose(true);
    }
  };

  const handleExportClick = () => {
    if (setShowExportModal) {
      setShowExportModal(true);
    }
  };

  const handleConfirmSwitch = (saveChanges) => {
    if (!saveChanges) {
      setSwitchEnvConfirmClose(false);
    }
  };

  const handleSaveDotEnv = (variables) => {
    if (!selectedDotEnvFile) return Promise.reject(new Error('No file selected'));
    return dispatch(saveDotEnvVariables(collection.uid, variables, selectedDotEnvFile));
  };

  const handleSaveDotEnvRaw = (content) => {
    if (!selectedDotEnvFile) return Promise.reject(new Error('No file selected'));
    return dispatch(saveDotEnvRaw(collection.uid, content, selectedDotEnvFile));
  };

  const handleCreateDotEnvInlineClick = () => {
    if (isModified || isDotEnvModified) {
      setSwitchEnvConfirmClose(true);
      return;
    }
    setIsCreatingDotEnvInline(true);
    setNewDotEnvName('.env');
    setDotEnvNameError('');
    setTimeout(() => {
      dotEnvInputRef.current?.focus();
      const input = dotEnvInputRef.current;
      if (input) {
        input.setSelectionRange(input.value.length, input.value.length);
      }
    }, 50);
  };

  const handleCancelDotEnvCreate = useCallback(() => {
    setIsCreatingDotEnvInline(false);
    setNewDotEnvName('.env');
    setDotEnvNameError('');
  }, []);

  useOnClickOutside(dotEnvCreateContainerRef, handleCancelDotEnvCreate, isCreatingDotEnvInline);

  const validateDotEnvName = (name) => {
    if (!name || name.trim() === '') {
      return 'Name is required';
    }

    if (!name.startsWith('.env')) {
      return 'File name must start with .env';
    }

    const validPattern = /^\.env[a-zA-Z0-9._-]*$/;
    if (!validPattern.test(name)) {
      return 'Invalid file name';
    }

    const exists = dotEnvFiles.some((f) => f.filename === name);
    if (exists) {
      return 'File already exists';
    }

    return null;
  };

  const handleSaveNewDotEnv = () => {
    const error = validateDotEnvName(newDotEnvName);
    if (error) {
      setDotEnvNameError(error);
      return;
    }

    dispatch(createDotEnvFile(collection.uid, newDotEnvName))
      .then(() => {
        toast.success(`${newDotEnvName} file created!`);
        setIsCreatingDotEnvInline(false);
        setNewDotEnvName('.env');
        setDotEnvNameError('');
        setSelectedDotEnvFile(newDotEnvName);
        setActiveView('dotenv');
        setDotEnvExpanded(true);
      })
      .catch((error) => {
        toast.error(error.message || 'Failed to create .env file');
      });
  };

  const handleDotEnvNameChange = (e) => {
    const value = e.target.value;
    if (!value.startsWith('.env')) {
      setNewDotEnvName('.env');
    } else {
      setNewDotEnvName(value);
    }
    if (dotEnvNameError) {
      setDotEnvNameError('');
    }
  };

  const handleDotEnvNameKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSaveNewDotEnv();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      handleCancelDotEnvCreate();
    } else if (e.key === 'Backspace') {
      const input = e.target;
      if (input.selectionStart <= 4 && input.selectionEnd <= 4) {
        e.preventDefault();
      }
    }
  };

  const handleDeleteDotEnvFile = (filename) => {
    dispatch(deleteDotEnvFile(collection.uid, filename))
      .then(() => {
        toast.success(`${filename} file deleted!`);
        handleDotEnvModifiedChange(false);
        if (selectedDotEnvFile === filename) {
          const remainingFiles = dotEnvFiles.filter((f) => f.filename !== filename);
          if (remainingFiles.length > 0) {
            setSelectedDotEnvFile(remainingFiles[0].filename);
          } else {
            setActiveView('environment');
            if (environments?.length) {
              const env = environments.find((e) => e.uid === activeEnvironmentUid) || environments[0];
              setSelectedEnvironment(env);
            }
          }
        }
      })
      .catch((error) => {
        toast.error(error.message || 'Failed to delete .env file');
      });
  };

  const handleDotEnvViewModeChange = (mode) => {
    setDotEnvViewMode(mode);
  };

  const activeEnvUid = activeView === 'environment' ? selectedEnvironment?.uid : undefined;

  const trimmedSearchText = searchText.trim();

  const [declaredGroups, setDeclaredGroups, assignments, setAssignments] = useEnvironmentGroups(collection?.pathname);

  const environmentTree = useMemo(
    () => buildEnvironmentTree(environments || [], { groups: declaredGroups || [], assignments: assignments || {} }),
    [environments, declaredGroups, assignments]
  );

  const filteredEnvironmentTree = useMemo(
    () => (trimmedSearchText ? filterEnvironmentTree(environmentTree, trimmedSearchText) : environmentTree),
    [environmentTree, trimmedSearchText]
  );

  const [expandedKeys, setExpandedKeys] = useState(() => new Set());

  const activeEnvName = useMemo(
    () => (environments || []).find((env) => env.uid === activeEnvUid)?.name,
    [environments, activeEnvUid]
  );

  useEffect(() => {
    const keys = new Set(collectGroupKeys(environmentTree));
    if (activeEnvName) {
      ancestorsOfEnvName(activeEnvName).forEach((key) => keys.add(key));
    }
    setExpandedKeys(keys);
  }, [environmentTree, activeEnvName]);

  const toggleGroup = useCallback((key) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const groupRenameRef = useRef(null);

  const findNodeByPath = (nodes, path) => {
    let siblings = nodes || [];
    let node = null;
    for (const label of path) {
      node = siblings.find((n) => n.label === label);
      if (!node) return null;
      siblings = node.children || [];
    }
    return node;
  };

  // An environment can only be named after an existing group if that node carries no
  // environment yet — otherwise the node would be both an environment and a group, which
  // the settings tree cannot manage consistently.
  const envNameConflictsWithGroup = (label, parentPath = []) => {
    const target = findNodeByPath(environmentTree, [...(parentPath || []), label]);
    return Boolean(target && !target.env && target.children && target.children.length > 0);
  };

  // A declared group cannot sit exactly on top of an existing environment name.
  const groupPathConflictsWithEnv = (path) => {
    const target = findNodeByPath(environmentTree, path);
    return Boolean(target && target.env);
  };

  const persistGroups = async (nextGroups, nextAssignments = assignments) => {
    const normalized = (nextGroups || []).map(normalizeGroupPath).filter((p) => p.length > 0);
    const normalizedAssignments = {};
    Object.keys(nextAssignments || {}).forEach((name) => {
      const path = normalizeGroupPath(nextAssignments[name]);
      if (name && path.length > 0) {
        normalizedAssignments[name] = path;
      }
    });
    const previousGroups = declaredGroups;
    const previousAssignments = assignments;
    setDeclaredGroups(normalized);
    setAssignments(normalizedAssignments);
    const result = await saveEnvironmentGroups(collection?.pathname, normalized, normalizedAssignments);
    if (!result || result.success === false) {
      // Roll the optimistic update back so the tree does not drift from what is on disk.
      setDeclaredGroups(previousGroups);
      setAssignments(previousAssignments);
      toast.error(result?.error || __t("An error occurred while updating groups"));
    }
    return result;
  };

  const cancelGroupCreate = useCallback(() => {
    setCreatingGroupUnder(null);
    setNewGroupLabel('');
    setNewGroupError('');
  }, []);

  const cancelEnvCreate = useCallback(() => {
    setCreatingEnvUnder(null);
    setNewEnvLabel('');
    setNewEnvLabelError('');
  }, []);

  const cancelRenameGroup = useCallback(() => {
    setRenamingGroupKey(null);
    setGroupNameInput('');
    setGroupNameError('');
  }, []);

  const handleAddGroup = (parentPath) => {
    if ((parentPath || []).length >= MAX_LEVELS) {
      toast.error(__t("Maximum 3 levels allowed"));
      return;
    }
    setCreatingGroupUnder({ parentPath: [...(parentPath || [])] });
    setCreatingEnvUnder(null);
    setRenamingGroupKey(null);
    setNewGroupLabel('');
    setNewGroupError('');
    setTimeout(() => groupCreateRef.current?.focus(), 50);
  };

  const submitNewGroup = async () => {
    const label = newGroupLabel.trim();
    if (!label) {
      setNewGroupError(__t("Name is required"));
      return;
    }
    if (!validateName(label)) {
      setNewGroupError(validateNameError(label));
      return;
    }
    const parentPath = creatingGroupUnder?.parentPath || [];
    const candidate = [...parentPath, label];
    if (candidate.length > MAX_LEVELS) {
      setNewGroupError(__t("Maximum 3 levels allowed"));
      return;
    }
    const duplicate = (declaredGroups || []).map(normalizeGroupPath).some((p) => p.length === candidate.length && pathStartsWith(p, candidate));
    if (duplicate) {
      setNewGroupError(__t("Group already exists"));
      return;
    }
    if (groupPathConflictsWithEnv(candidate)) {
      setNewGroupError(__t("This name is already used by an environment"));
      return;
    }
    await persistGroups([...(declaredGroups || []).map(normalizeGroupPath), candidate], assignments);
    cancelGroupCreate();
  };

  const handleAddEnvUnder = (parentPath) => {
    if ((parentPath || []).length >= MAX_LEVELS) {
      toast.error(__t("Maximum 3 levels allowed"));
      return;
    }
    setCreatingEnvUnder({ parentPath: [...(parentPath || [])] });
    setCreatingGroupUnder(null);
    setRenamingGroupKey(null);
    setNewEnvLabel('');
    setNewEnvLabelError('');
    setTimeout(() => envCreateRef.current?.focus(), 50);
  };

  const submitNewEnvUnder = async () => {
    const label = newEnvLabel.trim();
    if (!label) {
      setNewEnvLabelError(__t("Name is required"));
      return;
    }
    const parentPath = creatingEnvUnder?.parentPath || [];
    // The environment file keeps the name the user typed — it is NOT prefixed with the
    // parent group path. The hierarchy is shown purely by its recorded assignment.
    const envName = label;
    if (parentPath.length + 1 > MAX_LEVELS) {
      setNewEnvLabelError(__t("Maximum 3 levels allowed"));
      return;
    }
    const error = validateEnvironmentName(envName);
    if (error) {
      setNewEnvLabelError(error);
      return;
    }
    if (envNameConflictsWithGroup(envName, parentPath)) {
      setNewEnvLabelError(__t("This name is already used by a group"));
      return;
    }
    const created = await createEnvironment(envName);
    if (created) {
      // Remember the group this environment belongs to, so renaming the group never
      // has to rename the environment file. Use the real (possibly de-duplicated) name.
      const actualName = (created && created.name) || envName;
      await persistGroups(declaredGroups, { ...(assignments || {}), [actualName]: [...parentPath] });
      cancelEnvCreate();
    }
  };

  const startRenameGroup = (node) => {
    setRenamingGroupKey(node.key);
    setGroupNameInput(node.label);
    setGroupNameError('');
    setCreatingGroupUnder(null);
    setCreatingEnvUnder(null);
    setTimeout(() => groupRenameRef.current?.focus(), 50);
  };

  const submitRenameGroup = async (node) => {
    const newLabel = groupNameInput.trim();
    if (!newLabel) {
      setGroupNameError(__t("Name is required"));
      return;
    }
    if (newLabel === node.label) {
      cancelRenameGroup();
      return;
    }
    if (!validateName(newLabel)) {
      setGroupNameError(validateNameError(newLabel));
      return;
    }
    const oldPath = node.path;
    const parentPath = oldPath.slice(0, -1);
    const newPath = [...parentPath, newLabel];
    const sibling = findNodeByPath(environmentTree, newPath);
    if (sibling && sibling.key !== node.key) {
      setGroupNameError(__t("Group already exists"));
      return;
    }

    const nextGroups = (declaredGroups || [])
      .map(normalizeGroupPath)
      .map((p) => (p.length >= oldPath.length && pathStartsWith(p, oldPath) ? [...newPath, ...p.slice(oldPath.length)] : p));

    // Keep the environments exactly as they are (do NOT rename their files). Instead record
    // their parent group path in `assignments` and remap it to the new group path, so they
    // still render under the renamed group.
    const nextAssignments = { ...(assignments || {}) };
    collectSubtreeEnvironments(node).forEach((environment) => {
      const recorded = nextAssignments[environment.name] ? normalizeGroupPath(nextAssignments[environment.name]) : null;
      const currentParent = recorded || splitEnvName(environment.name).slice(0, -1);
      const remapped =
        currentParent.length >= oldPath.length && pathStartsWith(currentParent, oldPath)
          ? [...newPath, ...currentParent.slice(oldPath.length)]
          : [...newPath];
      nextAssignments[environment.name] = remapped;
    });

    await persistGroups(nextGroups, nextAssignments);
    toast.success(__t("Group renamed!"));
    cancelRenameGroup();
  };

  const deleteGroup = async (node) => {
    if (subtreeHasEnvironments(node)) {
      toast.error(__t("This group still contains environments. Remove them first."));
      return;
    }
    const hasChildGroups = (declaredGroups || [])
      .map(normalizeGroupPath)
      .some((p) => p.length > node.path.length && pathStartsWith(p, node.path));
    if (hasChildGroups) {
      toast.error(__t("This group still contains sub-groups. Remove them first."));
      return;
    }
    const nextGroups = (declaredGroups || []).map(normalizeGroupPath).filter((p) => !(p.length >= node.path.length && pathStartsWith(p, node.path)));
    const nextAssignments = {};
    Object.keys(assignments || {}).forEach((name) => {
      const path = normalizeGroupPath(assignments[name]);
      if (!(path.length >= node.path.length && pathStartsWith(path, node.path))) {
        nextAssignments[name] = path;
      }
    });
    const result = await persistGroups(nextGroups, nextAssignments);
    if (result && result.success !== false) {
      toast.success(__t("Group deleted!"));
    }
  };

  useOnClickOutside(groupRenameRef, () => renamingGroupKey && cancelRenameGroup(), Boolean(renamingGroupKey));
  useOnClickOutside(groupCreateRef, () => creatingGroupUnder && cancelGroupCreate(), Boolean(creatingGroupUnder));
  useOnClickOutside(envCreateRef, () => creatingEnvUnder && cancelEnvCreate(), Boolean(creatingEnvUnder));

  const visibleRows = useMemo(
    () => flattenEnvironmentTree(filteredEnvironmentTree, trimmedSearchText ? null : expandedKeys),
    [filteredEnvironmentTree, trimmedSearchText, expandedKeys]
  );

  // Environments in the same order as the rendered tree (used for selection / shortcuts).
  const filteredEnvironments = useMemo(
    () => visibleRows.filter(({ node }) => node.env).map(({ node }) => node.env),
    [visibleRows]
  );

  const showCreateRow = trimmedSearchText !== '' && filteredEnvironments.length === 0 && !isCreatingInline;

  const handleSearchChange = (value) => {
    setSearchText(value);
    setCreateRowError('');
  };

  const handleCreateRowClick = () => {
    const error = validateEnvironmentName(trimmedSearchText);
    if (error) {
      setCreateRowError(error);
      return;
    }
    if (envNameConflictsWithGroup(trimmedSearchText, [])) {
      setCreateRowError(__t("This name is already used by a group"));
      return;
    }
    if (isModified || isDotEnvModified) {
      setSwitchEnvConfirmClose(true);
      return;
    }
    createEnvironment(trimmedSearchText).then((created) => {
      if (created) handleSearchChange('');
    });
  };

  const selection = useEnvironmentListSelection({
    filteredEnvironments,
    activeEnvUid,
    onOpenEnvironment: handleEnvironmentClick
  });

  const scopeRef = useRef(null);

  // With nothing selected, the Delete shortcut acts on the open environment, as long as the search isn't hiding it.
  const openEnvUid = filteredEnvironments.some((env) => env.uid === activeEnvUid) ? activeEnvUid : undefined;

  const actions = useEnvironmentActions({
    scopeRef,
    environments,
    selectedEnvUids: selection.selectedEnvUids,
    fallbackEnvUid: openEnvUid,
    onRenameEnvironment: handleEnvironmentDoubleClick,
    onClearSelection: selection.clearSelection
  });

  const { closeMenu } = actions;
  const { selectAllEnvs } = selection;

  // With the context menu open, selecting all also closes it (the row menu closes itself).
  const handleSelectAllShortcut = useCallback(() => {
    closeMenu();
    selectAllEnvs();
  }, [closeMenu, selectAllEnvs]);

  useEnvironmentShortcuts({
    scopeRef,
    hasSelection: selection.hasSelection,
    canDelete: selection.hasSelection || Boolean(openEnvUid),
    isModalOpen: actions.isModalOpen || switchEnvConfirmClose,
    isMenuOpen: actions.isMenuOpen,
    onClearSelection: selection.clearSelection,
    onSelectAll: handleSelectAllShortcut,
    onDelete: actions.deleteFromShortcut
  });

  const targetCount = actions.targetEnvironments.length;
  const { isAllSelected } = selection;
  const { openExportModal, handleRenameTarget, openCopyModal, openDeleteModal } = actions;

  const contextMenuItems = useMemo(
    () =>
      buildEnvironmentMenuItems({
        selectedCount: targetCount,
        isAllSelected,
        onExport: openExportModal,
        onRename: handleRenameTarget,
        onDuplicate: openCopyModal,
        onSelectAll: selectAllEnvs,
        onDelete: openDeleteModal
      }),
    [targetCount, isAllSelected, openExportModal, handleRenameTarget, openCopyModal, selectAllEnvs, openDeleteModal]
  );

  const selectedDotEnvData = dotEnvFiles.find((f) => f.filename === selectedDotEnvFile);


  const renderGroupCreateRow = (depth = 0) => (
    <div className="environment-item creating" data-testid="env-group-create-row" style={{ paddingLeft: `${8 + depth * 14}px` }}>
      <div className="rename-container" onDoubleClick={(e) => e.stopPropagation()}>
        <input
          ref={groupCreateRef}
          type="text"
          className="environment-name-input"
          data-testid="env-group-create-input"
          placeholder={__t("New group name")}
          value={newGroupLabel}
          onChange={(e) => {
            setNewGroupLabel(e.target.value);
            if (newGroupError) setNewGroupError('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submitNewGroup();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              cancelGroupCreate();
            }
          }}
          autoComplete="off"
          spellCheck="false"
        />
        <div className="inline-actions">
          <button className="inline-action-btn save" onClick={submitNewGroup} onMouseDown={(e) => e.preventDefault()} title={__t("Save")}>
            <IconCheck size={14} strokeWidth={2} />
          </button>
          <button className="inline-action-btn cancel" onClick={cancelGroupCreate} onMouseDown={(e) => e.preventDefault()} title={__t("Cancel")}>
            <IconX size={14} strokeWidth={2} />
          </button>
        </div>
      </div>
      {newGroupError && <div className="inline-error">{newGroupError}</div>}
    </div>
  );

  const renderEnvCreateRow = (depth = 0) => (
    <div className="environment-item creating" data-testid="env-create-in-group-row" style={{ paddingLeft: `${8 + depth * 14}px` }}>
      <div className="rename-container" onDoubleClick={(e) => e.stopPropagation()}>
        <input
          ref={envCreateRef}
          type="text"
          className="environment-name-input"
          data-testid="env-create-in-group-input"
          placeholder={__t("New environment name")}
          value={newEnvLabel}
          onChange={(e) => {
            setNewEnvLabel(e.target.value);
            if (newEnvLabelError) setNewEnvLabelError('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submitNewEnvUnder();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              cancelEnvCreate();
            }
          }}
          autoComplete="off"
          spellCheck="false"
        />
        <div className="inline-actions">
          <button className="inline-action-btn save" onClick={submitNewEnvUnder} onMouseDown={(e) => e.preventDefault()} title={__t("Save")}>
            <IconCheck size={14} strokeWidth={2} />
          </button>
          <button className="inline-action-btn cancel" onClick={cancelEnvCreate} onMouseDown={(e) => e.preventDefault()} title={__t("Cancel")}>
            <IconX size={14} strokeWidth={2} />
          </button>
        </div>
      </div>
      {newEnvLabelError && <div className="inline-error">{newEnvLabelError}</div>}
    </div>
  );

  const renderContent = () => {
    if (activeView === 'dotenv' && selectedDotEnvFile && selectedDotEnvData) {
      return (
        <DotEnvFileDetails
          title={selectedDotEnvFile}
          onDelete={() => handleDeleteDotEnvFile(selectedDotEnvFile)}
          dotEnvExists={selectedDotEnvData?.exists}
          viewMode={dotEnvViewMode}
          onViewModeChange={handleDotEnvViewModeChange}
        >
          <DotEnvFileEditor
            variables={selectedDotEnvData?.variables || []}
            onSave={handleSaveDotEnv}
            onSaveRaw={handleSaveDotEnvRaw}
            isModified={isDotEnvModified}
            setIsModified={handleDotEnvModifiedChange}
            dotEnvExists={selectedDotEnvData?.exists}
            viewMode={dotEnvViewMode}
            collection={collection}
          />
        </DotEnvFileDetails>
      );
    }

    if (selectedEnvironment) {
      return (
        <EnvironmentSelectionProvider environments={environments} onSelect={handleEnvironmentClick}>
          <EnvironmentDetails
            environment={selectedEnvironment}
            setIsModified={setIsModified}
            originalEnvironmentVariables={originalEnvironmentVariables}
            collection={collection}
            searchQuery={envSearchQuery}
            setSearchQuery={setEnvSearchQuery}
            isSearchExpanded={isEnvSearchExpanded}
            setIsSearchExpanded={setIsEnvSearchExpanded}
            debouncedSearchQuery={debouncedEnvSearchQuery}
            searchInputRef={envSearchInputRef}
          />
        </EnvironmentSelectionProvider>
      );
    }

    return (
      <div className="empty-state">
        <IconFileAlert size={48} strokeWidth={1.5} />
        <div className="title">{__t("No Environments")}</div>
        <div className="actions">
          <Button size="sm" color="secondary" onClick={() => handleCreateEnvClick()}>{__t("Create Environment")}</Button>
          <Button size="sm" color="secondary" onClick={() => handleImportClick()}>{__t("Import Environment")}</Button>
        </div>
      </div>
    );
  };

  return (
    <StyledWrapper>
      {openImportModal && (
        <ImportEnvironmentModal type="collection" collection={collection} onClose={() => setOpenImportModal(false)} />
      )}

      {actions.isExportModalOpen && (
        <ExportEnvironmentModal
          environments={environments}
          preselectedEnvironmentUids={actions.targetEnvironments.map((env) => env.uid)}
          environmentType="collection"
          onClose={actions.closeExportModal}
        />
      )}

      {actions.isCopyModalOpen && actions.targetEnvironments[0] && (
        <CopyEnvironment
          collection={collection}
          environment={actions.targetEnvironments[0]}
          onClose={actions.closeCopyModal}
        />
      )}

      {actions.isDeleteModalOpen && (
        <DeleteCollectionEnvironments
          collectionUid={collection.uid}
          environments={actions.targetEnvironments}
          activeEnvironmentUid={activeEnvironmentUid}
          onClose={actions.closeDeleteModal}
        />
      )}

      <ContextMenu
        visible={actions.isContextMenuOpen}
        position={actions.menuPosition}
        items={contextMenuItems}
        onClose={actions.closeMenu}
        data-testid="env-context-menu"
      />

      <div className="environments-container">
        {switchEnvConfirmClose && (
          <div className="confirm-switch-overlay">
            <ConfirmSwitchEnv onCancel={() => handleConfirmSwitch(false)} />
          </div>
        )}

        <div className="sidebar">

          <div className="sections-container">
            <CollapsibleSection
              title={__t("Environments")}
              contentRef={scopeRef}
              contentTabIndex={-1}
              contentTestId="collection-environments-section-content"
              onContentClick={selection.handleBackgroundClick}
              expanded={environmentsExpanded}
              onToggle={() => setEnvironmentsExpanded(!environmentsExpanded)}
              actions={(
                <>
                  <button
                    type="button"
                    className="btn-action"
                    onClick={() => {
                      if (!environmentsExpanded) setEnvironmentsExpanded(true);
                      handleAddGroup([]);
                    }}
                    title={__t("Create group")}
                    data-testid="create-env-group"
                  >
                    <IconFolderPlus size={14} strokeWidth={1.5} />
                  </button>
                  <button
                    type="button"
                    className="btn-action"
                    onClick={() => {
                      if (!environmentsExpanded) setEnvironmentsExpanded(true);
                      handleCreateEnvClick();
                    }}
                    title={__t("Create environment")}
                    data-testid="create-environment"
                  >
                    <IconPlus size={14} strokeWidth={1.5} />
                  </button>
                  <button
                    type="button"
                    className="btn-action"
                    onClick={() => {
                      if (!environmentsExpanded) setEnvironmentsExpanded(true);
                      handleImportClick();
                    }}
                    title={__t("Import environment")}
                    data-testid="import-environment-btn"
                  >
                    <IconDownload size={14} strokeWidth={1.5} />
                  </button>
                  <button
                    type="button"
                    className="btn-action"
                    onClick={() => {
                      if (!environmentsExpanded) setEnvironmentsExpanded(true);
                      handleExportClick();
                    }}
                    title={__t("Export environment")}
                  >
                    <IconUpload size={14} strokeWidth={1.5} />
                  </button>
                </>
              )}
            >
              <div className="env-list-search">
                <IconSearch size={13} strokeWidth={1.5} className="env-list-search-icon" />
                <input
                  ref={envListSearchInputRef}
                  type="text"
                  placeholder={__t("Search environments...")}
                  data-testid="collection-env-search-input"
                  value={searchText}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  className="env-list-search-input"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck="false"
                />
                {searchText && (
                  <button
                    className="env-list-search-clear"
                    title={__t("Clear search")}
                    onClick={() => handleSearchChange('')}
                    onMouseDown={(e) => e.preventDefault()}
                  >
                    <IconX size={13} strokeWidth={1.5} />
                  </button>
                )}
              </div>
              <div className="environments-list">
                {creatingGroupUnder && creatingGroupUnder.parentPath.length === 0 && renderGroupCreateRow(0)}
                {creatingEnvUnder && creatingEnvUnder.parentPath.length === 0 && renderEnvCreateRow(0)}
                {visibleRows.map(({ node, depth }) => {
                  const indentStyle = { paddingLeft: `${8 + depth * 14}px` };
                  const isExpanded = trimmedSearchText ? true : expandedKeys.has(node.key);

                  // Pure group / declared group header (no environment of its own at this node).
                  if (!node.env) {
                    const isRenamingThisGroup = renamingGroupKey === node.key;
                    return (
                      <React.Fragment key={node.key}>
                        <div
                          className="environment-item env-group-item"
                          data-testid="env-group-item"
                          style={indentStyle}
                          onClick={() => renamingGroupKey !== node.key && toggleGroup(node.key)}
                        >
                          {node.children.length > 0 ? (
                            <button
                              type="button"
                              className="env-group-chevron"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleGroup(node.key);
                              }}
                              title={isExpanded ? __t("Collapse") : __t("Expand")}
                              aria-label={isExpanded ? __t("Collapse") : __t("Expand")}
                            >
                              {isExpanded ? <IconChevronDown size={14} strokeWidth={1.5} /> : <IconChevronRight size={14} strokeWidth={1.5} />}
                            </button>
                          ) : (
                            <span className="env-group-chevron-spacer" />
                          )}
                          {isRenamingThisGroup ? (
                            <div className="rename-container" onDoubleClick={(e) => e.stopPropagation()}>
                              <input
                                ref={groupRenameRef}
                                type="text"
                                className="environment-name-input"
                                data-testid="env-group-rename-input"
                                value={groupNameInput}
                                onChange={(e) => {
                                  setGroupNameInput(e.target.value);
                                  if (groupNameError) setGroupNameError('');
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    submitRenameGroup(node);
                                  } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    cancelRenameGroup();
                                  }
                                }}
                                autoComplete="off"
                                spellCheck="false"
                              />
                              <div className="inline-actions">
                                <button className="inline-action-btn save" onClick={() => submitRenameGroup(node)} onMouseDown={(e) => e.preventDefault()} title={__t("Save")}>
                                  <IconCheck size={14} strokeWidth={2} />
                                </button>
                                <button className="inline-action-btn cancel" onClick={cancelRenameGroup} onMouseDown={(e) => e.preventDefault()} title={__t("Cancel")}>
                                  <IconX size={14} strokeWidth={2} />
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <span className="environment-name env-group-label" title={node.path.join(' / ')}>{node.label}</span>
                              <span className="env-group-count">{node.envCount}</span>
                              <div className="environment-actions env-group-actions">
                                <button className="btn-icon" title={__t("Add environment")} data-testid="env-group-add-env" onClick={(e) => { e.stopPropagation(); handleAddEnvUnder(node.path); }}>
                                  <IconFilePlus size={14} strokeWidth={1.5} />
                                </button>
                                <button className="btn-icon" title={__t("Add sub-group")} data-testid="env-group-add-group" onClick={(e) => { e.stopPropagation(); handleAddGroup(node.path); }}>
                                  <IconFolderPlus size={14} strokeWidth={1.5} />
                                </button>
                                <button className="btn-icon" title={__t("Rename")} data-testid="env-group-rename" onClick={(e) => { e.stopPropagation(); startRenameGroup(node); }}>
                                  <IconPencil size={14} strokeWidth={1.5} />
                                </button>
                                <button className="btn-icon" title={__t("Delete")} data-testid="env-group-delete" onClick={(e) => { e.stopPropagation(); deleteGroup(node); }}>
                                  <IconTrash size={14} strokeWidth={1.5} />
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                        {groupNameError && isRenamingThisGroup && <div className="inline-error">{groupNameError}</div>}
                        {creatingGroupUnder && arraysEqual(creatingGroupUnder.parentPath, node.path) && renderGroupCreateRow(node.path.length)}
                        {creatingEnvUnder && arraysEqual(creatingEnvUnder.parentPath, node.path) && renderEnvCreateRow(node.path.length)}
                      </React.Fragment>
                    );
                  }

                  const env = node.env;
                  const isGroup = node.children.length > 0;
                  const isEnvSelected = selection.isEnvSelected(env.uid);
                  const isEnvMultiSelected = isEnvSelected && selection.selectedEnvUids.length > 1;
                  const isEnvOpen = activeView === 'environment' && selectedEnvironment?.uid === env.uid;
                  return (
                    <div
                      key={env.uid}
                      id={env.uid}
                      data-testid="collection-env-list-item"
                      role="option"
                      aria-selected={isEnvSelected}
                      aria-current={isEnvOpen ? 'true' : undefined}
                      className={classnames('environment-item', {
                        'active': isEnvOpen,
                        'renaming': renamingEnvUid === env.uid,
                        'activated': activeEnvironmentUid === env.uid,
                        'is-selected': isEnvSelected
                      })}
                      style={indentStyle}
                      onClick={(e) => renamingEnvUid !== env.uid && selection.handleRowInteraction(e, env)}
                      onContextMenu={(e) => renamingEnvUid !== env.uid && actions.handleRowContextMenu(e, env)}
                      onDoubleClick={() => handleEnvironmentDoubleClick(env)}
                    >
                      {renamingEnvUid === env.uid ? (
                        <div className="rename-container" ref={renameContainerRef} onDoubleClick={(e) => e.stopPropagation()}>
                          <input
                            ref={inputRef}
                            type="text"
                            className="environment-name-input"
                            data-testid="env-rename-name-input"
                            value={newEnvName}
                            onChange={handleEnvNameChange}
                            onKeyDown={handleEnvNameKeyDown}
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="off"
                            spellCheck="false"
                          />
                          <div className="inline-actions">
                            <button
                              className="inline-action-btn save"
                              onClick={handleSaveRename}
                              onMouseDown={(e) => e.preventDefault()}
                              title={__t("Save")}
                            >
                              <IconCheck size={14} strokeWidth={2} />
                            </button>
                            <button
                              className="inline-action-btn cancel"
                              onClick={handleCancelRename}
                              onMouseDown={(e) => e.preventDefault()}
                              title={__t("Cancel")}
                            >
                              <IconX size={14} strokeWidth={2} />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          {isGroup && (
                            <button
                              type="button"
                              className="env-group-chevron"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleGroup(node.key);
                              }}
                              title={isExpanded ? __t("Collapse") : __t("Expand")}
                              aria-label={isExpanded ? __t("Collapse") : __t("Expand")}
                            >
                              {isExpanded ? <IconChevronDown size={14} strokeWidth={1.5} /> : <IconChevronRight size={14} strokeWidth={1.5} />}
                            </button>
                          )}
                          <ColorBadge color={env.color} size={8} />
                          <span className="environment-name" data-testid="collection-env-name" title={env.name}>{env.name}</span>
                          <div className="environment-actions">
                            {!isEnvMultiSelected && (
                              <RowActionsMenu
                                onExport={() => actions.openExportModal(env)}
                                onSelectAll={selection.selectAllEnvs}
                                isAllSelected={selection.isAllSelected}
                                onRename={() => handleEnvironmentDoubleClick(env)}
                                onDuplicate={() => actions.openCopyModal(env)}
                                onDelete={() => actions.openDeleteModal(env)}
                                onOpenChange={(open) => actions.handleRowMenuOpenChange(env, open)}
                              />
                            )}
                            {activeEnvironmentUid === env.uid ? (
                              <div className="activated-checkmark" title={__t("Active environment")}>
                                <IconCheck size={16} strokeWidth={2} />
                              </div>
                            ) : (
                              <button
                                className="activate-btn"
                                onClick={(e) => handleActivateEnvironment(e, env)}
                                data-testid="env-activate-btn"
                                title={__t("Activate environment")}
                              >
                                <IconCheck size={16} strokeWidth={2} />
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}

                {isCreatingInline && (
                  <div className="environment-item creating" ref={createContainerRef}>
                    <input
                      ref={inputRef}
                      type="text"
                      className="environment-name-input"
                      data-testid="env-create-name-input"
                      value={newEnvName}
                      onChange={handleEnvNameChange}
                      onKeyDown={handleEnvNameKeyDown}
                      placeholder={__t("Environment name...")}
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck="false"
                    />
                    <div className="inline-actions">
                      <button
                        className="inline-action-btn save"
                        onClick={handleSaveNewEnv}
                        onMouseDown={(e) => e.preventDefault()}
                        title={__t("Save")}
                        data-testid="env-create-save"
                      >
                        <IconCheck size={14} strokeWidth={2} />
                      </button>
                      <button
                        className="inline-action-btn cancel"
                        onClick={handleCancelCreate}
                        onMouseDown={(e) => e.preventDefault()}
                        title={__t("Cancel")}
                      >
                        <IconX size={14} strokeWidth={2} />
                      </button>
                    </div>
                  </div>
                )}

                {envNameError && (isCreatingInline || renamingEnvUid) && <div className="env-error">{envNameError}</div>}

                {filteredEnvironments.length === 0 && !isCreatingInline && (
                  <div className="no-env-file" data-testid="collection-env-empty">
                    <span>{__t("No environments")}</span>
                  </div>
                )}

                {showCreateRow && (
                  <>
                    <button
                      type="button"
                      className="environment-item create-from-search"
                      data-testid="collection-env-create-from-search"
                      onClick={handleCreateRowClick}
                    >
                      <span className="create-from-search-label">
                        <IconPlus size={14} strokeWidth={1.5} />
                        <span className="environment-name">{__t("Create")} <strong>{`"${trimmedSearchText}"`}</strong>
                        </span>
                      </span>
                    </button>
                    {createRowError && (
                      <div className="env-error" data-testid="collection-env-create-from-search-error">
                        {createRowError}
                      </div>
                    )}
                  </>
                )}
              </div>
            </CollapsibleSection>

            <CollapsibleSection
              title={__t(".env Files")}
              testId="dotenv-files-section"
              expanded={dotEnvExpanded}
              onToggle={() => setDotEnvExpanded(!dotEnvExpanded)}
              badge={dotEnvFiles.length}
              actions={(
                <button
                  className="btn-action"
                  onClick={handleCreateDotEnvInlineClick}
                  title={__t("Create .env file")}
                  data-testid="create-dotenv-file"
                >
                  <IconPlus size={14} strokeWidth={1.5} />
                </button>
              )}
            >
              <div className="environments-list">
                {dotEnvFiles.map((file) => (
                  <div
                    key={file.filename}
                    data-testid="dotenv-file-item"
                    className={classnames('environment-item', {
                      active: activeView === 'dotenv' && selectedDotEnvFile === file.filename
                    })}
                    onClick={() => handleDotEnvClick(file.filename)}
                  >
                    <span className="environment-name">{file.filename}</span>
                  </div>
                ))}

                {isCreatingDotEnvInline && (
                  <div className="environment-item creating" ref={dotEnvCreateContainerRef}>
                    <input
                      ref={dotEnvInputRef}
                      type="text"
                      className="environment-name-input"
                      data-testid="dotenv-name-input"
                      value={newDotEnvName}
                      onChange={handleDotEnvNameChange}
                      onKeyDown={handleDotEnvNameKeyDown}
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck="false"
                    />
                    <div className="inline-actions">
                      <button
                        className="inline-action-btn save"
                        onClick={handleSaveNewDotEnv}
                        onMouseDown={(e) => e.preventDefault()}
                        title={__t("Create")}
                      >
                        <IconCheck size={14} strokeWidth={2} />
                      </button>
                      <button
                        className="inline-action-btn cancel"
                        onClick={handleCancelDotEnvCreate}
                        onMouseDown={(e) => e.preventDefault()}
                        title={__t("Cancel")}
                      >
                        <IconX size={14} strokeWidth={2} />
                      </button>
                    </div>
                  </div>
                )}

                {dotEnvNameError && isCreatingDotEnvInline && <div className="env-error">{dotEnvNameError}</div>}

                {dotEnvFiles.length === 0 && !isCreatingDotEnvInline && (
                  <div className="no-env-file">
                    <span>{__t("No .env files")}</span>
                  </div>
                )}
              </div>
            </CollapsibleSection>
          </div>
        </div>

        {renderContent()}
      </div>
    </StyledWrapper>
  );
};

export default EnvironmentList;
