import { t as __t } from 'i18n/t';
import React from 'react';
import { useDispatch } from 'react-redux';
import { IconFileCode, IconTransform } from '@tabler/icons';
import { showMigrateToYmlModal } from 'providers/ReduxStore/slices/collection-migration';
import Button from 'ui/Button';
import StyledWrapper from './StyledWrapper';

const Migration = ({ collection }) => {
  const dispatch = useDispatch();

  // Only show for bru format collections
  if (collection.format !== 'bru') {
    return null;
  }

  const handleMigrateClick = () => {
    dispatch(
      showMigrateToYmlModal({
        collectionUid: collection.uid,
        collectionPathname: collection.pathname,
        collectionName: collection.name
      })
    );
  };

  return (
    <StyledWrapper>
      <div className="migration-section">
        <div className="text-lg font-medium flex items-center gap-2 mb-4">
          <IconTransform size={20} stroke={1.5} />
          Migration
        </div>

        <div className="flex items-start">
          <div className="icon-box migration flex-shrink-0 p-3 rounded-lg">
            <IconFileCode className="w-5 h-5" stroke={1.5} />
          </div>
          <div className="ml-4">
            <div className="font-medium">{__t("Migrate to YML file format")}</div>
            <div className="my-1 text-muted text-sm">{__t("This collection is stored in BRU format.")}{' '}{__t("Switch to YML.")}</div>
            <Button
              data-testid="migrate-collection-to-yml-button"
              size="sm"
              color="primary"
              className="mt-2"
              onClick={handleMigrateClick}
            >{__t("Convert to YML")}</Button>
          </div>
        </div>
      </div>
    </StyledWrapper>
  );
};

export default Migration;
