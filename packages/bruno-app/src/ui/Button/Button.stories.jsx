import { t as __t } from 'i18n/t';
import React from 'react';
import Button from './index';

export default {
  title: __t("Components/Button"),
  component: Button,
  parameters: {
    layout: 'centered'
  },
  tags: ['autodocs'],
  argTypes: {
    size: {
      control: 'select',
      options: ['xs', 'sm', 'base', 'md', 'lg'],
      description: __t("The size of the button")
    },
    variant: {
      control: 'select',
      options: ['filled', 'outline', 'ghost'],
      description: __t("The visual style variant of the button")
    },
    color: {
      control: 'select',
      options: ['primary', 'secondary', 'success', 'warning', 'danger'],
      description: __t("The color of the button")
    },
    fontWeight: {
      control: 'select',
      options: ['regular', 'medium'],
      description: __t("Font weight (default: regular for filled/ghost, medium for outline)")
    },
    rounded: {
      control: 'select',
      options: ['sm', 'base', 'md', 'lg', 'full'],
      description: __t("Border radius style")
    },
    disabled: {
      control: 'boolean',
      description: __t("Whether the button is disabled")
    },
    loading: {
      control: 'boolean',
      description: __t("Whether the button is in loading state")
    },
    fullWidth: {
      control: 'boolean',
      description: __t("Whether the button takes full width")
    },
    iconPosition: {
      control: 'select',
      options: ['left', 'right'],
      description: __t("Position of the icon relative to text")
    },
    children: {
      control: 'text',
      description: __t("Button text content")
    },
    onClick: { action: 'clicked' },
    onDoubleClick: { action: 'double-clicked' },
    onMouseEnter: { action: 'mouse-entered' },
    onMouseLeave: { action: 'mouse-left' }
  }
};

// Sample icon component for stories
const PlusIcon = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <line x1="12" y1="5" x2="12" y2="19"></line>
    <line x1="5" y1="12" x2="19" y2="12"></line>
  </svg>
);

const SendIcon = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <line x1="22" y1="2" x2="11" y2="13"></line>
    <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
  </svg>
);

const TrashIcon = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <polyline points="3 6 5 6 21 6"></polyline>
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
  </svg>
);

// Default story
export const Default = {
  args: {
    children: 'Button'
  }
};

// Variants
export const Filled = {
  render: () => (
    <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
      <Button variant="filled" color="primary">{__t("Primary")}</Button>
      <Button variant="filled" color="secondary">{__t("Secondary")}</Button>
      <Button variant="filled" color="success">{__t("Success")}</Button>
      <Button variant="filled" color="warning">{__t("Warning")}</Button>
      <Button variant="filled" color="danger">{__t("Danger")}</Button>
    </div>
  )
};

export const Outline = {
  render: () => (
    <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
      <Button variant="outline" color="primary">{__t("Primary")}</Button>
      <Button variant="outline" color="secondary">{__t("Secondary")}</Button>
      <Button variant="outline" color="success">{__t("Success")}</Button>
      <Button variant="outline" color="warning">{__t("Warning")}</Button>
      <Button variant="outline" color="danger">{__t("Danger")}</Button>
    </div>
  )
};

export const Ghost = {
  render: () => (
    <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
      <Button variant="ghost" color="primary">{__t("Primary")}</Button>
      <Button variant="ghost" color="secondary">{__t("Secondary")}</Button>
      <Button variant="ghost" color="success">{__t("Success")}</Button>
      <Button variant="ghost" color="warning">{__t("Warning")}</Button>
      <Button variant="ghost" color="danger">{__t("Danger")}</Button>
    </div>
  )
};

// With Icons
export const WithIconLeft = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <div>
        <h3 style={{ marginBottom: '12px', fontSize: '14px', fontWeight: 600 }}>{__t("Filled")}</h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Button variant="filled" size="xs" icon={<PlusIcon />} iconPosition="left">{__t("Add")}</Button>
          <Button variant="filled" size="sm" icon={<PlusIcon />} iconPosition="left">{__t("Add Item")}</Button>
          <Button variant="filled" size="base" icon={<PlusIcon />} iconPosition="left">{__t("Add Item")}</Button>
          <Button variant="filled" size="md" icon={<PlusIcon />} iconPosition="left">{__t("Add Item")}</Button>
          <Button variant="filled" size="lg" icon={<PlusIcon />} iconPosition="left">{__t("Add Item")}</Button>
        </div>
      </div>
      <div>
        <h3 style={{ marginBottom: '12px', fontSize: '14px', fontWeight: 600 }}>{__t("Outline")}</h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Button variant="outline" size="xs" icon={<PlusIcon />} iconPosition="left">{__t("Add")}</Button>
          <Button variant="outline" size="sm" icon={<PlusIcon />} iconPosition="left">{__t("Add Item")}</Button>
          <Button variant="outline" size="base" icon={<PlusIcon />} iconPosition="left">{__t("Add Item")}</Button>
          <Button variant="outline" size="md" icon={<PlusIcon />} iconPosition="left">{__t("Add Item")}</Button>
          <Button variant="outline" size="lg" icon={<PlusIcon />} iconPosition="left">{__t("Add Item")}</Button>
        </div>
      </div>
      <div>
        <h3 style={{ marginBottom: '12px', fontSize: '14px', fontWeight: 600 }}>{__t("Ghost")}</h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Button variant="ghost" size="xs" icon={<PlusIcon />} iconPosition="left">{__t("Add")}</Button>
          <Button variant="ghost" size="sm" icon={<PlusIcon />} iconPosition="left">{__t("Add Item")}</Button>
          <Button variant="ghost" size="base" icon={<PlusIcon />} iconPosition="left">{__t("Add Item")}</Button>
          <Button variant="ghost" size="md" icon={<PlusIcon />} iconPosition="left">{__t("Add Item")}</Button>
          <Button variant="ghost" size="lg" icon={<PlusIcon />} iconPosition="left">{__t("Add Item")}</Button>
        </div>
      </div>
    </div>
  )
};

export const WithIconRight = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <div>
        <h3 style={{ marginBottom: '12px', fontSize: '14px', fontWeight: 600 }}>{__t("Filled")}</h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Button variant="filled" size="xs" icon={<SendIcon />} iconPosition="right">{__t("Send")}</Button>
          <Button variant="filled" size="sm" icon={<SendIcon />} iconPosition="right">{__t("Send")}</Button>
          <Button variant="filled" size="base" icon={<SendIcon />} iconPosition="right">{__t("Send")}</Button>
          <Button variant="filled" size="md" icon={<SendIcon />} iconPosition="right">{__t("Send")}</Button>
          <Button variant="filled" size="lg" icon={<SendIcon />} iconPosition="right">{__t("Send")}</Button>
        </div>
      </div>
      <div>
        <h3 style={{ marginBottom: '12px', fontSize: '14px', fontWeight: 600 }}>{__t("Outline")}</h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Button variant="outline" size="xs" icon={<SendIcon />} iconPosition="right">{__t("Send")}</Button>
          <Button variant="outline" size="sm" icon={<SendIcon />} iconPosition="right">{__t("Send")}</Button>
          <Button variant="outline" size="base" icon={<SendIcon />} iconPosition="right">{__t("Send")}</Button>
          <Button variant="outline" size="md" icon={<SendIcon />} iconPosition="right">{__t("Send")}</Button>
          <Button variant="outline" size="lg" icon={<SendIcon />} iconPosition="right">{__t("Send")}</Button>
        </div>
      </div>
      <div>
        <h3 style={{ marginBottom: '12px', fontSize: '14px', fontWeight: 600 }}>{__t("Ghost")}</h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Button variant="ghost" size="xs" icon={<SendIcon />} iconPosition="right">{__t("Send")}</Button>
          <Button variant="ghost" size="sm" icon={<SendIcon />} iconPosition="right">{__t("Send")}</Button>
          <Button variant="ghost" size="base" icon={<SendIcon />} iconPosition="right">{__t("Send")}</Button>
          <Button variant="ghost" size="md" icon={<SendIcon />} iconPosition="right">{__t("Send")}</Button>
          <Button variant="ghost" size="lg" icon={<SendIcon />} iconPosition="right">{__t("Send")}</Button>
        </div>
      </div>
    </div>
  )
};

export const IconOnly = {
  args: {
    icon: <PlusIcon />,
    rounded: 'full',
    size: 'base'
  }
};

// States
export const Disabled = {
  render: () => (
    <div style={{ display: 'flex', gap: '48px' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <h3 style={{ marginBottom: '4px', fontSize: '14px', fontWeight: 600 }}>{__t("Enabled")}</h3>
        <Button variant="filled" color="primary">{__t("Primary")}</Button>
        <Button variant="filled" color="secondary">{__t("Secondary")}</Button>
        <Button variant="filled" color="success">{__t("Success")}</Button>
        <Button variant="filled" color="warning">{__t("Warning")}</Button>
        <Button variant="filled" color="danger">{__t("Danger")}</Button>
        <Button variant="outline" color="primary">{__t("Outline")}</Button>
        <Button variant="ghost" color="primary">{__t("Ghost")}</Button>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <h3 style={{ marginBottom: '4px', fontSize: '14px', fontWeight: 600 }}>{__t("Disabled")}</h3>
        <Button variant="filled" color="primary" disabled>{__t("Primary")}</Button>
        <Button variant="filled" color="secondary" disabled>{__t("Secondary")}</Button>
        <Button variant="filled" color="success" disabled>{__t("Success")}</Button>
        <Button variant="filled" color="warning" disabled>{__t("Warning")}</Button>
        <Button variant="filled" color="danger" disabled>{__t("Danger")}</Button>
        <Button variant="outline" color="primary" disabled>{__t("Outline")}</Button>
        <Button variant="ghost" color="primary" disabled>{__t("Ghost")}</Button>
      </div>
    </div>
  )
};

export const Loading = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <div>
        <h3 style={{ marginBottom: '12px', fontSize: '14px', fontWeight: 600 }}>{__t("Filled")}</h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Button variant="filled" size="xs" loading>{__t("Loading")}</Button>
          <Button variant="filled" size="sm" loading>{__t("Loading")}</Button>
          <Button variant="filled" size="base" loading>{__t("Loading")}</Button>
          <Button variant="filled" size="md" loading>{__t("Loading")}</Button>
          <Button variant="filled" size="lg" loading>{__t("Loading")}</Button>
        </div>
      </div>
      <div>
        <h3 style={{ marginBottom: '12px', fontSize: '14px', fontWeight: 600 }}>{__t("Outline")}</h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Button variant="outline" size="xs" loading>{__t("Loading")}</Button>
          <Button variant="outline" size="sm" loading>{__t("Loading")}</Button>
          <Button variant="outline" size="base" loading>{__t("Loading")}</Button>
          <Button variant="outline" size="md" loading>{__t("Loading")}</Button>
          <Button variant="outline" size="lg" loading>{__t("Loading")}</Button>
        </div>
      </div>
      <div>
        <h3 style={{ marginBottom: '12px', fontSize: '14px', fontWeight: 600 }}>{__t("Ghost")}</h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Button variant="ghost" size="xs" loading>{__t("Loading")}</Button>
          <Button variant="ghost" size="sm" loading>{__t("Loading")}</Button>
          <Button variant="ghost" size="base" loading>{__t("Loading")}</Button>
          <Button variant="ghost" size="md" loading>{__t("Loading")}</Button>
          <Button variant="ghost" size="lg" loading>{__t("Loading")}</Button>
        </div>
      </div>
    </div>
  )
};

// Rounded variants
export const Rounded = {
  render: () => (
    <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
      <Button rounded="sm">{__t("Small")}</Button>
      <Button rounded="base">{__t("Base")}</Button>
      <Button rounded="md">{__t("Medium")}</Button>
      <Button rounded="lg">{__t("Large")}</Button>
      <Button rounded="full">Full</Button>
    </div>
  )
};

// Full Width
export const FullWidth = {
  args: {
    children: 'Full Width Button',
    fullWidth: true
  },
  decorators: [
    (Story) => (
      <div style={{ width: '300px' }}>
        <Story />
      </div>
    )
  ]
};

// Combined Examples
export const DangerWithIcon = {
  args: {
    children: 'Delete',
    variant: 'filled',
    color: 'danger',
    icon: <TrashIcon />
  }
};

// All Colors Showcase
export const AllColors = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <div>
        <h3 style={{ marginBottom: '12px', fontSize: '14px', fontWeight: 600 }}>{__t("Filled Variant")}</h3>
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
          <Button variant="filled" color="primary">{__t("Primary")}</Button>
          <Button variant="filled" color="secondary">{__t("Secondary")}</Button>
          <Button variant="filled" color="success">{__t("Success")}</Button>
          <Button variant="filled" color="warning">{__t("Warning")}</Button>
          <Button variant="filled" color="danger">{__t("Danger")}</Button>
        </div>
      </div>
      <div>
        <h3 style={{ marginBottom: '12px', fontSize: '14px', fontWeight: 600 }}>{__t("Outline Variant")}</h3>
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
          <Button variant="outline" color="primary">{__t("Primary")}</Button>
          <Button variant="outline" color="secondary">{__t("Secondary")}</Button>
          <Button variant="outline" color="success">{__t("Success")}</Button>
          <Button variant="outline" color="warning">{__t("Warning")}</Button>
          <Button variant="outline" color="danger">{__t("Danger")}</Button>
        </div>
      </div>
      <div>
        <h3 style={{ marginBottom: '12px', fontSize: '14px', fontWeight: 600 }}>{__t("Ghost Variant")}</h3>
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
          <Button variant="ghost" color="primary">{__t("Primary")}</Button>
          <Button variant="ghost" color="secondary">{__t("Secondary")}</Button>
          <Button variant="ghost" color="success">{__t("Success")}</Button>
          <Button variant="ghost" color="warning">{__t("Warning")}</Button>
          <Button variant="ghost" color="danger">{__t("Danger")}</Button>
        </div>
      </div>
    </div>
  )
};

// All Sizes Showcase
export const AllSizes = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <div>
        <h3 style={{ marginBottom: '12px', fontSize: '14px', fontWeight: 600 }}>{__t("Filled")}</h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Button variant="filled" size="xs">{__t("Extra Small")}</Button>
          <Button variant="filled" size="sm">{__t("Small")}</Button>
          <Button variant="filled" size="base">{__t("Base")}</Button>
          <Button variant="filled" size="md">{__t("Medium")}</Button>
          <Button variant="filled" size="lg">{__t("Large")}</Button>
        </div>
      </div>
      <div>
        <h3 style={{ marginBottom: '12px', fontSize: '14px', fontWeight: 600 }}>{__t("Outline")}</h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Button variant="outline" size="xs">{__t("Extra Small")}</Button>
          <Button variant="outline" size="sm">{__t("Small")}</Button>
          <Button variant="outline" size="base">{__t("Base")}</Button>
          <Button variant="outline" size="md">{__t("Medium")}</Button>
          <Button variant="outline" size="lg">{__t("Large")}</Button>
        </div>
      </div>
      <div>
        <h3 style={{ marginBottom: '12px', fontSize: '14px', fontWeight: 600 }}>{__t("Ghost")}</h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Button variant="ghost" size="xs">{__t("Extra Small")}</Button>
          <Button variant="ghost" size="sm">{__t("Small")}</Button>
          <Button variant="ghost" size="base">{__t("Base")}</Button>
          <Button variant="ghost" size="md">{__t("Medium")}</Button>
          <Button variant="ghost" size="lg">{__t("Large")}</Button>
        </div>
      </div>
    </div>
  )
};
