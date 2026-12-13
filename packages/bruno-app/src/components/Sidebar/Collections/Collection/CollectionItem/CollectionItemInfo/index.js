import { t as __t } from 'i18n/t';
import React from 'react';
import Modal from 'components/Modal';
import Help from 'components/Help';
import { getItemTypeLabel } from 'utils/collections';

const CollectionItemInfo = ({ item, onClose }) => {
  const { name, filename, type } = item;
  const itemTypeLabel = getItemTypeLabel(item);

  return (
    <Modal
      size="md"
      title={__t("Info")}
      handleCancel={onClose}
      hideCancel={true}
      hideFooter={true}
    >
      <div className="w-fit flex flex-col h-full">
        <table className="w-full border-collapse">
          <tbody>
            <tr className="">
              <td className="py-2 px-2 text-left text-muted ">
                {itemTypeLabel} {__t("Name")}</td>
              <td className="py-2 px-2 text-nowrap truncate max-w-[500px]" title={name}>
                <span className="mr-2">:</span>{name}
              </td>
            </tr>
            <tr className="">
              <td className="py-2 px-2 text-left text-muted flex items-center">
                {type == 'folder' ? __t("Folder Name") : __t("File Name")}
                <small className="font-normal text-muted ml-1">{__t("(on filesystem)")}</small>
                {type == 'folder' ? (
                  <Help width="300">
                    <p>{__t("The name of the folder on your filesystem.")}</p>
                  </Help>
                ) : (
                  <Help width="300">
                    <p>{__t("Bruno saves each request as a file in your collection's folder.")}</p>
                  </Help>
                )}
              </td>
              <td className="py-2 px-2 break-all text-nowrap truncate max-w-[500px]" title={filename}>
                <span className="mr-2">:</span>
                {filename}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </Modal>
  );
};

export default CollectionItemInfo;
