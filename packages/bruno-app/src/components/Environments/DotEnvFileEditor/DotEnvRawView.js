import React from 'react';
import CodeEditor from 'components/CodeEditor';
import { t as __t } from 'i18n/t';

const DotEnvRawView = ({
  collection,
  item,
  theme,
  value,
  onChange,
  onSave,
  onReset,
  isSaving
}) => {
  return (
    <>
      <div className="raw-editor-container" data-testid="dotenv-raw-editor">
        <CodeEditor
          collection={collection}
          item={item}
          theme={theme}
          value={value}
          onEdit={onChange}
          onSave={onSave}
          mode="text/plain"
          enableVariableHighlighting={false}
          enableBrunoVarInfo={false}
        />
      </div>
      <div className="button-container">
        <div className="flex items-center">
          <button type="button" className="submit" onClick={onSave} disabled={isSaving} data-testid="save-dotenv-raw">
            {isSaving ? __t("Saving...") : __t("Save")}
          </button>
          <button type="button" className="submit reset ml-2" onClick={onReset} disabled={isSaving} data-testid="reset-dotenv-raw">{__t("Reset")}</button>
        </div>
      </div>
    </>
  );
};

export default DotEnvRawView;
