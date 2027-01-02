import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Card, Flex, Progress, Typography, theme } from 'antd';
import { CloseOutlined, DownloadOutlined, SyncOutlined } from '@ant-design/icons';
import { t } from './dashboard-i18n.js';
import { useDashboardLanguage } from './dashboard-language.jsx';

export function useDesktopUpdate(actions) {
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!actions) return;
    let initial = true;
    const unsubscribe = actions.subscribe((next) => {
      initial = false;
      setState(next);
    });
    void actions
      .get()
      .then((next) => {
        if (initial) setState(next);
      })
      .catch(() => {});
    return () => {
      initial = false;
      unsubscribe();
    };
  }, [actions]);
  if (!actions || !state) return null;
  return {
    desktop: true,
    busy: state.status === 'checking' || state.status === 'downloading',
    info: { ...state, hasUpdate: Boolean(state.latestVersion) },
  };
}

export function DesktopUpdateCard({ update, actions }) {
  useDashboardLanguage();
  const { token } = theme.useToken();
  const { visible, status, currentVersion, latestVersion, percent, portable } = update.info;
  if (!visible) return null;
  const installable = status === 'available' || status === 'failed';
  const messages = {
    checking: t('检查中'),
    current: t('当前无需更新'),
    unavailable: t('版本检查暂不可用'),
    available: t('发现新版本'),
    failed: t('更新未完成'),
    downloading: t('正在更新'),
    downloaded: t('请退出应用，用下载的 AppImage 替换旧文件。'),
  };
  return createPortal(
    <Card
      size="small"
      role="region"
      aria-label="Comet Desktop"
      className="desktop-update-card"
      style={{ background: token.colorBgElevated, boxShadow: token.boxShadowSecondary }}
      styles={{ body: { padding: 'var(--dashboard-panel-inset, 16px)' } }}
    >
      <Flex vertical gap={12}>
        <Flex align="center" justify="space-between" gap={8}>
          <Typography.Text strong>Comet Desktop</Typography.Text>
          <Button
            type="text"
            size="small"
            icon={<CloseOutlined />}
            aria-label={t('关闭窗口')}
            onClick={() => void actions.dismiss()}
          />
        </Flex>
        <Flex vertical gap={4} role="status">
          <Typography.Text
            type={status === 'failed' || status === 'unavailable' ? 'danger' : undefined}
          >
            {update.busy && <SyncOutlined spin />} {messages[status]}
          </Typography.Text>
          <Typography.Text style={{ color: 'var(--color-muted)' }}>
            v{currentVersion}
            {latestVersion && <> → v{latestVersion}</>}
          </Typography.Text>
          {installable && !portable && (
            <Typography.Text style={{ color: 'var(--color-muted)' }}>
              {t('下载完成后将打开安装程序并退出 Comet Desktop。')}
            </Typography.Text>
          )}
        </Flex>
        {status === 'downloading' && <Progress percent={percent} status="active" />}
        {!update.busy && (
          <Flex wrap gap={8} align="center" justify="space-between">
            <Typography.Link
              href="https://github.com/rpamis/comet/releases/latest"
              target="_blank"
              rel="noreferrer"
            >
              {t('更新内容')}
            </Typography.Link>
            {installable && (
              <Flex wrap gap={8}>
                <Button onClick={() => void actions.dismiss()}>{t('暂不更新')}</Button>
                <Button
                  type="primary"
                  icon={<DownloadOutlined />}
                  onClick={() => void actions.install(latestVersion)}
                >
                  {portable ? t('下载') + ' AppImage' : t('立即更新')}
                </Button>
              </Flex>
            )}
            {status === 'unavailable' && (
              <Button onClick={() => void actions.check()}>{t('重试')}</Button>
            )}
          </Flex>
        )}
      </Flex>
    </Card>,
    document.body,
  );
}
