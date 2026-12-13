import { useState } from 'react';
import { t as __t } from 'i18n/t';
import Portal from 'components/Portal';
import Modal from 'components/Modal';
import TextInput from 'ui/TextInput';
import TargetFolderTree from './TargetFolderTree';

/**
 * TargetFolderPickerModal
 *
 * Full-size picker for the folder that receives the synced requests. Like the
 * endpoint picker the selection is a draft: "Confirm" hands the folder back,
 * "Cancel" / Esc / the close button drop it.
 */
const TargetFolderPickerModal = ({ items, collectionPath, value, onConfirm, onClose }) => {
  const [draft, setDraft] = useState(value || '');

  return (
    <Portal>
      <Modal
        size="md"
        title={__t('Target folder')}
        confirmText={__t('Confirm')}
        cancelText={__t('Cancel')}
        handleCancel={() => onClose()}
        handleConfirm={() => onConfirm(draft)}
        dataTestId="target-folder-picker-modal"
      >
        <div className="flex flex-col gap-3">
          <p className="text-xs opacity-70">
            {__t('Folder (relative to the collection) that receives the requests. Pick a folder in the tree, or type a new name; leave empty for the collection root.')}
          </p>

          <TargetFolderTree
            items={items}
            collectionPath={collectionPath}
            value={draft}
            onChange={setDraft}
            dataTestId="target-folder-picker-tree"
          />

          <div>
            <label className="block text-xs mb-1">{__t('Or type a new folder name')}</label>
            <TextInput
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={__t('Collection root')}
              data-testid="target-folder-picker-input"
            />
          </div>

          <div className="text-xs opacity-60" data-testid="target-folder-picker-value">
            {__t('Selected: {folder}').replace('{folder}', draft || __t('Collection root'))}
          </div>
        </div>
      </Modal>
    </Portal>
  );
};

export default TargetFolderPickerModal;
