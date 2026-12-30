import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react';
import { Button, Radio, Select, Slider, Switch } from 'antd';
import { MoonOutlined, SunOutlined } from '@ant-design/icons';
import './dashboard-appearance.css';
import { useDashboardGlass } from './use-dashboard-glass.js';
import { dashboardLanguageOptions, setDashboardLanguage, t } from './dashboard-i18n.js';
import { useDashboardLanguage } from './dashboard-language.jsx';
import {
  FONT_SCALE_STORAGE_KEY,
  normalizeFontScale,
  readFontScale,
  writeFontScale,
} from './font-scale.js';

export const DashboardAppearanceContext = createContext(null);

export function useDashboardAppearance({ embedded = false, themeRoot = null, initialGlass } = {}) {
  const { glass, updateGlass } = useDashboardGlass({ embedded, initialGlass });
  const [fontScale, setFontScale] = useState(() => (embedded ? 100 : readFontScale()));
  useLayoutEffect(() => {
    const root = embedded ? themeRoot : document.documentElement;
    root?.style.setProperty('--dashboard-font-scale', String(fontScale / 100));
    if (!embedded) writeFontScale(fontScale);
  }, [embedded, themeRoot, fontScale]);
  useEffect(() => {
    if (embedded) return undefined;
    const sync = (event) => {
      if (event.key === FONT_SCALE_STORAGE_KEY || event.key === null) setFontScale(readFontScale());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [embedded]);
  const updateFontScale = useCallback((value) => setFontScale(normalizeFontScale(value)), []);
  return { fontScale, updateFontScale, embedded, glass, updateGlass };
}

export function DashboardAppearanceSettings() {
  const language = useDashboardLanguage();
  const { fontScale, updateFontScale, embedded, theme, updateTheme, glass, updateGlass } =
    useContext(DashboardAppearanceContext);
  return (
    <div className="dashboard-settings-stack dashboard-appearance-settings">
      <div className="dashboard-settings-section-head">
        <h3>{t('外观')}</h3>
        <p>
          {t(
            embedded
              ? '调整当前预览的文字大小，重新加载后恢复默认。'
              : '调整主题和文字大小，所有项目沿用此浏览器的偏好。',
          )}
        </p>
      </div>
      <section
        className="dashboard-settings-panel dashboard-language-panel"
        aria-labelledby="dashboard-language-label"
      >
        <div className="dashboard-appearance-field-copy">
          <h4 id="dashboard-language-label">{t('界面语言')}</h4>
          <p>{t('选择此浏览器使用的显示语言。')}</p>
        </div>
        <Select
          virtual={false}
          aria-labelledby="dashboard-language-label"
          value={language}
          onChange={setDashboardLanguage}
          options={dashboardLanguageOptions}
          optionRender={({ data }) => <span lang={data.locale}>{data.label}</span>}
          className="dashboard-language-select"
        />
      </section>
      <section
        className="dashboard-settings-panel dashboard-theme-panel"
        aria-labelledby="dashboard-theme-label"
      >
        <div className="dashboard-theme-heading">
          <h4 id="dashboard-theme-label">{t('主题模式')}</h4>
          <p>{t(embedded ? '官网预览固定为亮色模式' : '选择适合你的工作环境，即时生效。')}</p>
        </div>
        <Radio.Group
          name="dashboard-theme"
          role="radiogroup"
          aria-labelledby="dashboard-theme-label"
          className="dashboard-theme-options"
          value={theme}
          onChange={(event) => updateTheme(event.target.value)}
          disabled={embedded}
        >
          {[
            {
              value: 'light',
              label: '亮色',
              description: '明亮、清晰的工作界面',
              Icon: SunOutlined,
            },
            { value: 'dark', label: '暗色', description: '适合低光环境', Icon: MoonOutlined },
          ].map(({ value, label, description, Icon }) => (
            <Radio key={value} value={value} aria-label={t(label)} className="dashboard-theme-card">
              <span className={`dashboard-theme-preview is-${value}`} aria-hidden="true">
                <span className="theme-preview-window-bar">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="theme-preview-sidebar">
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
                <span className="theme-preview-content">
                  <span className="theme-preview-toolbar" />
                  <span className="theme-preview-cards">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="theme-preview-chart">
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                </span>
              </span>
              <span className="dashboard-theme-card-copy">
                <strong>
                  <Icon />
                  {t(label)}
                </strong>
                <span>{t(description)}</span>
              </span>
            </Radio>
          ))}
        </Radio.Group>
        {!embedded && (
          <div className="dashboard-glass-option">
            <div className="dashboard-appearance-field-copy">
              <h4 id="dashboard-glass-label">{t('玻璃效果')}</h4>
              <p id="dashboard-glass-description">{t('为面板和弹窗添加磨砂质感与动态高光。')}</p>
            </div>
            <Switch
              aria-labelledby="dashboard-glass-label"
              aria-describedby="dashboard-glass-description"
              checked={glass}
              onChange={updateGlass}
            />
          </div>
        )}
      </section>
      <section className="dashboard-settings-panel" aria-labelledby="dashboard-font-size-label">
        <div className="dashboard-font-size-heading">
          <h4 id="dashboard-font-size-label">{t('字体大小')}</h4>
          <output aria-live="polite">
            {fontScale}%{fontScale === 100 ? ` · ${t('默认')}` : ''}
          </output>
        </div>
        <div className="dashboard-font-size-control">
          <span aria-hidden="true" className="dashboard-font-size-small">
            A
          </span>
          <Slider
            min={90}
            max={150}
            step={5}
            value={fontScale}
            onChange={updateFontScale}
            marks={{ 100: t('默认') }}
            ariaLabelForHandle={t('字体大小')}
            tooltip={{ formatter: (value) => `${value}%` }}
          />
          <span aria-hidden="true" className="dashboard-font-size-large">
            A
          </span>
        </div>
        <div className="dashboard-type-preview" aria-label={t('字体预览')}>
          <span className="dashboard-type-preview-label">{t('字体预览')}</span>
          <strong>{t('工作流概览')}</strong>
          <p>{t('当前应用的步骤、执行状态与产物。')}</p>
          <code>comet dashboard</code>
        </div>
        <div className="dashboard-font-size-actions">
          <span>{t('拖动即时生效，100% 保持原有字号。')}</span>
          <Button onClick={() => updateFontScale(100)} disabled={fontScale === 100}>
            {t('恢复默认')}
          </Button>
        </div>
      </section>
    </div>
  );
}
