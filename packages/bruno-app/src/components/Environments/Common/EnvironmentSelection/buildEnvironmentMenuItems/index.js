import { t as __t } from 'i18n/t';
import { IconUpload, IconEdit, IconCopy, IconTrash, IconChecks } from '@tabler/icons';
import { SelectAllShortcutHint, DeleteShortcutHint } from '../ShortcutHints';

/**
 * @param {Object} params
 * @param {number} [params.selectedCount=1]
 * @param {boolean} params.isAllSelected
 */
const buildEnvironmentMenuItems = ({
  selectedCount = 1,
  isAllSelected,
  onExport,
  onRename,
  onDuplicate,
  onSelectAll,
  onDelete
}) => {
  const items = [
    {
      id: 'export',
      label: __t("Export"),
      leftSection: IconUpload,
      onClick: onExport
    },
    { id: 'divider-1', type: 'divider' }
  ];

  if (selectedCount === 1) {
    items.push(
      {
        id: 'rename',
        label: __t("Rename"),
        leftSection: IconEdit,
        onClick: onRename
      },
      {
        id: 'duplicate',
        label: __t("Duplicate"),
        leftSection: IconCopy,
        onClick: onDuplicate
      },
      { id: 'divider-2', type: 'divider' }
    );
  }

  items.push(
    {
      id: 'select-all',
      label: isAllSelected ? __t("Unselect all") : __t("Select all"),
      leftSection: IconChecks,
      shortcut: <SelectAllShortcutHint />,
      onClick: onSelectAll
    },
    { id: 'divider-3', type: 'divider' },
    {
      id: 'delete',
      label: selectedCount > 1 ? `Delete (${selectedCount})` : __t("Delete"),
      leftSection: IconTrash,
      className: 'delete-item',
      shortcut: <DeleteShortcutHint />,
      onClick: onDelete
    }
  );

  return items;
};

export default buildEnvironmentMenuItems;
