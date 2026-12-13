import { t as __t } from 'i18n/t';
const inputsConfig = [
  {
    key: 'authorizationUrl',
    label: __t("Authorization URL")
  },
  {
    key: 'accessTokenUrl',
    label: __t("Access Token URL")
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
  },
  {
    key: 'state',
    label: __t("State"),
    tooltip: __t("If left empty, Bruno automatically generates a secure random value to help protect against CSRF attacks.")
  }
];

export { inputsConfig };
