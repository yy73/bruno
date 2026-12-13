import { t as __t } from 'i18n/t';
import React, { useState } from 'react';
import Checkbox from './index';

export default {
  title: __t("Components/Checkbox"),
  component: Checkbox,
  parameters: {
    layout: 'centered'
  },
  tags: ['autodocs'],
  argTypes: {
    size: {
      control: 'select',
      options: ['sm', 'md', 'lg', 'xl'],
      description: __t("The size of the checkbox")
    },
    checked: {
      control: 'boolean',
      description: __t("Whether the checkbox is checked")
    },
    disabled: {
      control: 'boolean',
      description: __t("Whether the checkbox is disabled")
    },
    indeterminate: {
      control: 'boolean',
      description: __t("Tri-state \"some, not all\" visual, e.g. for a \"select all\" checkbox. Does not affect `checked`.")
    },
    label: {
      control: 'text',
      description: __t("Optional label rendered next to the checkbox")
    },
    ariaLabel: {
      control: 'text',
      description: __t("Accessible name when there is no visible label (e.g. icon-only checkboxes)")
    },
    ariaLabelledBy: {
      control: 'text',
      description: __t("ID of an external element to use as the accessible name, instead of ariaLabel")
    },
    onChange: { action: 'changed' }
  }
};

const Controlled = (args) => {
  const [checked, setChecked] = useState(!!args.checked);
  return <Checkbox {...args} checked={checked} onChange={(e) => setChecked(e.target.checked)} />;
};

export const Default = {
  render: (args) => <Controlled {...args} />,
  args: {
    label: __t("Accept terms and conditions")
  }
};

export const Sizes = {
  tags: ['!dev'],
  render: () => (
    <div style={{ display: 'flex', alignItems: 'center', gap: '24px' }}>
      <Checkbox size="sm" checked label={__t("Small")} onChange={() => {}} />
      <Checkbox size="md" checked label={__t("Medium")} onChange={() => {}} />
      <Checkbox size="lg" checked label={__t("Large")} onChange={() => {}} />
      <Checkbox size="xl" checked label={__t("Extra Large")} onChange={() => {}} />
    </div>
  )
};

export const States = {
  tags: ['!dev'],
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <Checkbox label={__t("Unchecked")} checked={false} onChange={() => {}} />
      <Checkbox label={__t("Checked")} checked onChange={() => {}} />
      <Checkbox label={__t("Disabled unchecked")} checked={false} disabled onChange={() => {}} />
      <Checkbox label={__t("Disabled checked")} checked disabled onChange={() => {}} />
    </div>
  )
};

export const WithoutLabel = {
  tags: ['!dev'],
  args: {
    checked: true
  },
  render: (args) => <Controlled {...args} />
};

export const Indeterminate = {
  tags: ['!dev'],
  render: () => (
    <div style={{ display: 'flex', alignItems: 'center', gap: '24px' }}>
      <Checkbox size="sm" indeterminate label={__t("Small")} onChange={() => {}} />
      <Checkbox size="md" indeterminate label={__t("Medium")} onChange={() => {}} />
      <Checkbox size="lg" indeterminate label={__t("Large")} onChange={() => {}} />
      <Checkbox size="xl" indeterminate label={__t("Extra Large")} onChange={() => {}} />
    </div>
  )
};

const SelectAllDemo = ({ size, disabled, label = 'Select all' }) => {
  const [items, setItems] = useState([
    { id: 1, label: __t("Item 1"), selected: true },
    { id: 2, label: __t("Item 2"), selected: false },
    { id: 3, label: __t("Item 3"), selected: false }
  ]);

  const selectedCount = items.filter((item) => item.selected).length;
  const allSelected = selectedCount === items.length;
  const someSelected = selectedCount > 0 && !allSelected;

  const toggleAll = (e) => {
    const next = e.target.checked;
    setItems(items.map((item) => ({ ...item, selected: next })));
  };

  const toggleOne = (id) => {
    setItems(items.map((item) => (item.id === id ? { ...item, selected: !item.selected } : item)));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <Checkbox
        size={size}
        disabled={disabled}
        label={label}
        checked={allSelected}
        indeterminate={someSelected}
        onChange={toggleAll}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', paddingLeft: '20px' }}>
        {items.map((item) => (
          <Checkbox
            key={item.id}
            size={size}
            disabled={disabled}
            label={item.label}
            checked={item.selected}
            onChange={() => toggleOne(item.id)}
          />
        ))}
      </div>
    </div>
  );
};

export const SelectAll = {
  args: {
    size: 'md',
    disabled: false,
    label: __t("Select all")
  },
  render: (args) => <SelectAllDemo {...args} />
};
