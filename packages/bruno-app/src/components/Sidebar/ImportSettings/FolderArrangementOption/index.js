import { t as __t } from 'i18n/t';
import ImportSettingRow from 'components/Sidebar/ImportSettings/ImportSettingRow';
import ImportSettingDropdown from 'components/Sidebar/ImportSettings/ImportSettingDropdown';

const folderArrangementOptions = [
  { value: 'tags', label: __t("Tags") },
  { value: 'path', label: __t("Paths") }
];

const FolderArrangementOption = ({ value, onChange, disabled = false, className }) => (
  <ImportSettingRow
    className={className}
    label={__t("Folder arrangement")}
    description={__t("Select whether to create folders according to the spec's paths or tags.")}
    disabled={disabled}
  >
    <ImportSettingDropdown options={folderArrangementOptions} value={value} onChange={onChange} testId="grouping" disabled={disabled} />
  </ImportSettingRow>
);

export default FolderArrangementOption;
