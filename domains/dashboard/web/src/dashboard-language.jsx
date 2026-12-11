import React, { useEffect, useSyncExternalStore } from 'react';
import { Button, Dropdown } from 'antd';
import { TranslationOutlined } from '@ant-design/icons';
import deDE from 'antd/locale/de_DE';
import enUS from 'antd/locale/en_US';
import esES from 'antd/locale/es_ES';
import frFR from 'antd/locale/fr_FR';
import hiIN from 'antd/locale/hi_IN';
import idID from 'antd/locale/id_ID';
import itIT from 'antd/locale/it_IT';
import jaJP from 'antd/locale/ja_JP';
import koKR from 'antd/locale/ko_KR';
import ptBR from 'antd/locale/pt_BR';
import zhCN from 'antd/locale/zh_CN';
import 'dayjs/locale/de';
import 'dayjs/locale/es';
import 'dayjs/locale/fr';
import 'dayjs/locale/hi';
import 'dayjs/locale/id';
import 'dayjs/locale/it';
import 'dayjs/locale/ja';
import 'dayjs/locale/ko';
import 'dayjs/locale/pt-br';
import 'dayjs/locale/zh-cn';
import {
  dashboardLanguageOptions,
  getDashboardLanguage,
  setDashboardLanguage,
  subscribeDashboardLanguage,
  t,
} from './dashboard-i18n.js';

const antDesignLocales = {
  zh: zhCN,
  en: enUS,
  fr: frFR,
  de: deDE,
  hi: hiIN,
  id: idID,
  it: itIT,
  ja: jaJP,
  ko: koKR,
  'pt-BR': ptBR,
  'es-419': esES,
  'es-ES': esES,
};

export function useDashboardAntDesignLocale() {
  return antDesignLocales[useDashboardLanguage()];
}

const languageMenuItems = dashboardLanguageOptions.map(({ value, label, locale }) => ({
  key: value,
  label: <span lang={locale}>{label}</span>,
}));

export function useDashboardLanguage() {
  return useSyncExternalStore(subscribeDashboardLanguage, getDashboardLanguage, () => 'zh');
}

export function useDashboardFormLanguage(form) {
  const language = useDashboardLanguage();
  useEffect(() => {
    const fields = form.getFieldsError().flatMap((field) => {
      const errors = field.errors.map((error) => t(error));
      return errors.some((error, index) => error !== field.errors[index])
        ? [{ name: field.name, errors }]
        : [];
    });
    if (fields.length) form.setFields(fields);
  }, [form, language]);
}

export function DashboardLanguageSwitch() {
  const language = useDashboardLanguage();
  return (
    <Dropdown
      trigger={['click']}
      menu={{
        items: languageMenuItems,
        selectable: true,
        selectedKeys: [language],
        onClick: ({ key }) => setDashboardLanguage(key),
      }}
    >
      <Button
        className="comet-language-switch"
        icon={<TranslationOutlined aria-hidden="true" />}
        aria-label={t('界面语言')}
        aria-haspopup="menu"
        title={t('界面语言')}
      />
    </Dropdown>
  );
}
