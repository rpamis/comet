import React from 'react';
import { RobotOutlined } from '@ant-design/icons';
import { platformLogo } from './agent-platform-logos.js';

export function AgentPlatformLabel({ platformId, label }) {
  const src = platformLogo(platformId);
  return (
    <span className="dashboard-agent-platform-label" title={label}>
      {src ? <img src={src} alt="" width="18" height="18" /> : <RobotOutlined aria-hidden="true" />}
      <span>{label}</span>
    </span>
  );
}

export function connectionOptions(connections) {
  return connections.map(({ id, platformId, label }) => ({
    value: id,
    title: label,
    label: <AgentPlatformLabel platformId={platformId} label={label} />,
  }));
}
