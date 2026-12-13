import { t as __t } from 'i18n/t';
import Button from 'ui/Button';
import Modal from 'components/Modal';

const DisconnectSyncModal = ({ onConfirm, onClose }) => {
  return (
    <Modal
      size="sm"
      title={__t("Disconnect Sync")}
      hideFooter={true}
      handleCancel={onClose}
    >
      <div className="disconnect-modal">
        <p className="disconnect-message">
          <>{__t("Are you sure you want to disconnect OpenAPI sync?")} </> <br /> <br />
          <>{__t("This will only disconnect the sync configuration. Your collection will remain intact.")}</>
        </p>
        <div className="disconnect-actions">
          <Button variant="ghost" color="secondary" onClick={onClose}>{__t("Cancel")}</Button>
          <Button color="danger" onClick={onConfirm}>{__t("Disconnect")}</Button>
        </div>
      </div>
    </Modal>
  );
};

export default DisconnectSyncModal;
