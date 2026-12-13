import { t as __t } from 'i18n/t';
import { IconBox, IconCopy, IconEdit, IconFolder, IconX, IconTrash } from '@tabler/icons';
import StatusBadge from 'ui/StatusBadge';
import { getRevealInFolderLabel } from 'utils/common/platform';

const API_SPEC_MENU = [
  { id: 'generate-collection', leftSection: IconBox, label: __t("Generate Collection") },
  { id: 'clone', leftSection: IconCopy, label: __t("Clone") },
  { id: 'rename', leftSection: IconEdit, label: __t("Rename") },
  { id: 'reveal', leftSection: IconFolder, label: getRevealInFolderLabel() },
  { id: 'divider-1', type: 'divider' },
  { id: 'remove', leftSection: IconX, label: __t("Remove") },
  { id: 'delete', leftSection: IconTrash, label: __t("Delete"), className: 'delete-item' }
];

export const getApiSpecMenuItems = ({ handlers }) =>
  API_SPEC_MENU
    .map((item) => (item.type === 'divider' ? item : { ...item, onClick: handlers[item.id] }));
