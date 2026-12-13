import { useState } from 'react';
import { t as __t } from 'i18n/t';
import Portal from 'components/Portal';
import Modal from 'components/Modal';
import Button from 'ui/Button';
import TextInput from 'ui/TextInput';

const endpointsOf = (controller) => controller.endpoints || [];

/**
 * EndpointPickerModal
 *
 * Full-size picker for the controllers / endpoints a project sync should import.
 * Selections are a draft: "Confirm" hands them back, "Cancel" / Esc / the close
 * button drop them, so the summary in the parent modal never changes by accident.
 */
const EndpointPickerModal = ({
  discovery,
  scanning,
  scanError,
  includeText,
  onIncludeChange,
  onScan,
  canScan,
  selectedClasses: committedClasses,
  selectedMethods: committedMethods,
  onConfirm,
  onClose
}) => {
  const controllers = discovery?.controllers || [];
  // The parent stores "nothing selected" as "import everything", so an empty
  // committed selection has to open as "everything ticked".
  const committedIsEmpty = !(committedClasses || []).length && !(committedMethods || []).length;
  const [selectedClasses, setSelectedClasses] = useState(() =>
    committedIsEmpty ? controllers.map((controller) => controller.qualifiedName) : committedClasses || []
  );
  const [selectedMethods, setSelectedMethods] = useState(() => (committedIsEmpty ? [] : committedMethods || []));
  const [expanded, setExpanded] = useState([]);
  const [filterText, setFilterText] = useState('');

  const isEndpointSelected = (controller, endpoint) =>
    selectedClasses.includes(controller.qualifiedName) || selectedMethods.includes(endpoint.key);

  const isControllerAllSelected = (controller) => {
    const endpoints = endpointsOf(controller);
    if (endpoints.length === 0) {
      return selectedClasses.includes(controller.qualifiedName);
    }
    return endpoints.every((endpoint) => isEndpointSelected(controller, endpoint));
  };
  const isControllerSomeSelected = (controller) =>
    endpointsOf(controller).some((endpoint) => isEndpointSelected(controller, endpoint));

  const toggleExpand = (qualifiedName) => {
    setExpanded((prev) => (prev.includes(qualifiedName) ? prev.filter((x) => x !== qualifiedName) : [...prev, qualifiedName]));
  };

  const toggleController = (controller) => {
    const qualifiedName = controller.qualifiedName;
    const keys = new Set(endpointsOf(controller).map((endpoint) => endpoint.key));
    if (isControllerAllSelected(controller)) {
      setSelectedClasses((prev) => prev.filter((x) => x !== qualifiedName));
      setSelectedMethods((prev) => prev.filter((key) => !keys.has(key)));
    } else {
      setSelectedClasses((prev) => (prev.includes(qualifiedName) ? prev : [...prev, qualifiedName]));
      setSelectedMethods((prev) => prev.filter((key) => !keys.has(key)));
    }
  };

  const toggleEndpoint = (controller, endpoint) => {
    const qualifiedName = controller.qualifiedName;
    const endpoints = endpointsOf(controller);
    if (isEndpointSelected(controller, endpoint)) {
      if (selectedClasses.includes(qualifiedName)) {
        // Demote from class-level to method-level: keep the other endpoints.
        setSelectedClasses((prev) => prev.filter((x) => x !== qualifiedName));
        const others = endpoints.filter((x) => x.key !== endpoint.key).map((x) => x.key);
        setSelectedMethods((prev) => {
          const next = new Set(prev);
          others.forEach((key) => next.add(key));
          next.delete(endpoint.key);
          return [...next];
        });
      } else {
        setSelectedMethods((prev) => prev.filter((key) => key !== endpoint.key));
      }
    } else {
      setSelectedMethods((prev) => (prev.includes(endpoint.key) ? prev : [...prev, endpoint.key]));
    }
  };

  const selectAll = () => {
    setSelectedClasses(controllers.map((controller) => controller.qualifiedName));
    setSelectedMethods([]);
  };

  const clearAll = () => {
    setSelectedClasses([]);
    setSelectedMethods([]);
  };

  // Scanning inside the picker starts from "everything ticked" (same default as the
  // first scan used to set on the parent) and never touches the parent's selection.
  const runScan = async () => {
    const result = await onScan();
    if (result?.controllers) {
      setSelectedClasses(result.controllers.map((controller) => controller.qualifiedName));
      setSelectedMethods([]);
      setExpanded([]);
    }
  };

  const totalEndpoints = controllers.reduce((n, controller) => n + endpointsOf(controller).length, 0);
  const selectedEndpoints = controllers.reduce(
    (n, controller) => n + endpointsOf(controller).filter((endpoint) => isEndpointSelected(controller, endpoint)).length,
    0
  );

  const filterNeedle = filterText.trim().toLowerCase();
  const filteredControllers = controllers.filter((controller) => {
    if (!filterNeedle) {
      return true;
    }
    const hay = [
      controller.simpleName,
      controller.qualifiedName,
      controller.tag,
      controller.description,
      ...endpointsOf(controller).map((endpoint) => `${endpoint.method} ${endpoint.path} ${endpoint.summary || ''} ${endpoint.operationId || ''}`)
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(filterNeedle);
  });

  const renderController = (controller) => {
    const endpoints = endpointsOf(controller);
    const allSelected = isControllerAllSelected(controller);
    const someSelected = !allSelected && isControllerSomeSelected(controller);
    const isOpen = expanded.includes(controller.qualifiedName);

    return (
      <div key={controller.qualifiedName} className="flex flex-col">
        <div className="flex items-center gap-2 px-1 py-1" style={{ borderTop: '1px solid var(--color-border)' }}>
          <input
            type="checkbox"
            checked={allSelected}
            ref={(el) => {
              if (el) {
                el.indeterminate = someSelected;
              }
            }}
            onChange={() => toggleController(controller)}
            data-testid={`endpoint-class-${controller.qualifiedName}`}
            data-qn={controller.qualifiedName}
          />
          <button
            type="button"
            className="flex-1 text-left text-xs"
            onClick={() => toggleExpand(controller.qualifiedName)}
            data-testid={`endpoint-expand-${controller.qualifiedName}`}
          >
            <span className="font-semibold">{controller.simpleName}</span>
            {controller.tag ? <span className="opacity-60"> · {controller.tag}</span> : null}
            <span className="opacity-60"> ({endpoints.length})</span>
          </button>
          <span className="text-xs opacity-60">{isOpen ? '▾' : '▸'}</span>
        </div>
        {isOpen ? (
          <div className="flex flex-col pl-6">
            {endpoints.length === 0 ? <div className="text-xs opacity-60 px-2 py-1">{__t('No endpoints')}</div> : null}
            {endpoints.map((endpoint) => (
              <label key={endpoint.key} className="flex items-center gap-2 px-1 py-0.5 text-xs">
                <input
                  type="checkbox"
                  checked={isEndpointSelected(controller, endpoint)}
                  onChange={() => toggleEndpoint(controller, endpoint)}
                  data-testid={`endpoint-method-${endpoint.key}`}
                  data-key={endpoint.key}
                />
                <span className="font-mono">{endpoint.method}</span>
                <span className="font-mono truncate" title={endpoint.path}>
                  {endpoint.path}
                </span>
                {endpoint.summary ? <span className="opacity-60 truncate">— {endpoint.summary}</span> : null}
              </label>
            ))}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <Portal>
      <Modal
        size="lg"
        title={__t('Choose endpoints')}
        confirmText={__t('Confirm ({selected}/{total})')
          .replace('{selected}', String(selectedEndpoints))
          .replace('{total}', String(totalEndpoints))}
        cancelText={__t('Cancel')}
        handleCancel={() => onClose()}
        handleConfirm={() => onConfirm({ classes: selectedClasses, methods: selectedMethods })}
        dataTestId="endpoint-picker-modal"
      >
        <div className="flex flex-col gap-3">
          <p className="text-xs opacity-70">
            {__t('Scan the project, then tick whole controllers or single endpoints. Nothing selected = import everything.')}
          </p>

          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label className="block text-xs mb-1">{__t('Package prefixes (optional)')}</label>
              <TextInput
                value={includeText}
                onChange={(e) => onIncludeChange(e.target.value)}
                placeholder="com.example"
                data-testid="project-sync-include"
              />
            </div>
            <Button
              type="button"
              color="secondary"
              variant="ghost"
              onClick={runScan}
              disabled={scanning || !canScan}
              data-testid="project-sync-scan"
            >
              {scanning ? __t('Scanning…') : __t('Scan endpoints')}
            </Button>
          </div>

          {scanError ? (
            <div className="text-xs" style={{ color: 'var(--color-danger)' }}>
              {scanError}
            </div>
          ) : null}

          {discovery ? (
            <>
              <div className="flex items-center gap-2">
                <div className="flex-1">
                  <TextInput
                    value={filterText}
                    onChange={(e) => setFilterText(e.target.value)}
                    placeholder={__t('Filter endpoints…')}
                    data-testid="project-sync-filter"
                  />
                </div>
                <Button type="button" color="secondary" variant="ghost" onClick={selectAll} data-testid="project-sync-select-all">
                  {__t('Select all')}
                </Button>
                <Button type="button" color="secondary" variant="ghost" onClick={clearAll} data-testid="project-sync-clear">
                  {__t('Clear')}
                </Button>
              </div>

              <div className="text-xs opacity-60" data-testid="endpoint-picker-count">
                {__t('Selected {selected} of {total} endpoints')
                  .replace('{selected}', String(selectedEndpoints))
                  .replace('{total}', String(totalEndpoints))}
              </div>

              <div className="overflow-auto" style={{ maxHeight: '56vh' }} data-testid="endpoint-picker-tree">
                {filteredControllers.length === 0 ? (
                  <div className="text-xs opacity-60 p-2">{__t('No controllers found')}</div>
                ) : (
                  filteredControllers.map(renderController)
                )}
              </div>

              {selectedEndpoints === 0 ? (
                <div className="text-xs" style={{ color: '#d97706' }}>
                  {__t('Nothing selected = import all endpoints')}
                </div>
              ) : null}
            </>
          ) : (
            <div className="text-xs opacity-60">
              {__t('Scan the project to pick specific controllers or endpoints. Leave unscanned to import everything.')}
            </div>
          )}
        </div>
      </Modal>
    </Portal>
  );
};

export default EndpointPickerModal;
