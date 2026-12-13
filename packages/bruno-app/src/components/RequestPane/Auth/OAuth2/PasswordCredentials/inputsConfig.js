import { t as __t } from 'i18n/t';
const inputsConfig = [
  {
    key: 'accessTokenUrl',
    label: __t("Access Token URL")
  },
  {
    key: 'username',
    label: __t("Username")
  },
  {
    key: 'password',
    label: __t("Password"),
    isSecret: true
  },
  {
    key: 'clientId',
    label: __t("Client ID")
  },
  {
    key: 'clientSecret',
    label: __t("Client Secret"),
    isSecret: true
  },
  {
    key: 'scope',
    label: __t("Scope")
  }
];

export { inputsConfig };
