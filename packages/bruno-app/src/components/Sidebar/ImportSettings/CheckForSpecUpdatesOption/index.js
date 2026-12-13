import { t as __t } from 'i18n/t';
import ToggleSwitch from 'components/ToggleSwitch';
import ImportSettingRow from 'components/Sidebar/ImportSettings/ImportSettingRow';

const CheckForSpecUpdatesOption = ({ checked, onChange, disabled = false, showSwagger2Note = false, testId, descriptionTestId, className }) => (
  <ImportSettingRow
    className={className}
    label={__t("Check for Spec Updates")}
    description={showSwagger2Note
      ? __t("OpenAPI Sync is not supported for Swagger 2.0 specs.")
      : __t("Stay notified of spec changes and sync your collection with the spec.")}
    descriptionTestId={descriptionTestId}
    disabled={disabled}
    isSwitch
  >
    <ToggleSwitch isOn={checked} handleToggle={() => onChange(!checked)} disabled={disabled} size="2xs" data-testid={testId} />
  </ImportSettingRow>
);

export default CheckForSpecUpdatesOption;
