import React from 'react';

/**
 * Assertion operators
 *
 * eq          : equal to
 * neq         : not equal to
 * gt          : greater than
 * gte         : greater than or equal to
 * lt          : less than
 * lte         : less than or equal to
 * in          : in
 * notIn       : not in
 * contains    : contains
 * notContains : not contains
 * length      : length
 * matches     : matches
 * notMatches  : not matches
 * startsWith  : starts with
 * endsWith    : ends with
 * between     : between
 * isEmpty     : is empty
 * isNotEmpty  : is not empty
 * isNull      : is null
 * isUndefined : is undefined
 * isDefined   : is defined
 * isTruthy    : is truthy
 * isFalsy     : is falsy
 * isJson      : is json
 * isNumber    : is number
 * isString    : is string
 * isBoolean   : is boolean
 * isArray     : is array
 */

const AssertionOperator = ({ operator, onChange }) => {
  const operators = [
    'eq',
    'neq',
    'gt',
    'gte',
    'lt',
    'lte',
    'in',
    'notIn',
    'contains',
    'notContains',
    'length',
    'matches',
    'notMatches',
    'startsWith',
    'endsWith',
    'between',
    'isEmpty',
    'isNotEmpty',
    'isNull',
    'isUndefined',
    'isDefined',
    'isTruthy',
    'isFalsy',
    'isJson',
    'isNumber',
    'isString',
    'isBoolean',
    'isArray'
  ];

  const handleChange = (e) => {
    onChange(e.target.value);
  };

  const OPERATOR_LABELS = {
    eq: '等于',
    neq: '不等于',
    gt: '大于',
    gte: '大于等于',
    lt: '小于',
    lte: '小于等于',
    in: '包含于',
    notIn: '不包含于',
    contains: '包含',
    notContains: '不包含',
    length: '长度',
    matches: '匹配',
    notMatches: '不匹配',
    startsWith: '开头为',
    endsWith: '结尾为',
    between: '介于',
    isEmpty: '为空',
    isNotEmpty: '不为空',
    isNull: '为 null',
    isUndefined: '为 undefined',
    isDefined: '已定义',
    isTruthy: '为真值',
    isFalsy: '为假值',
    isJson: '为 JSON',
    isNumber: '为数字',
    isString: '为字符串',
    isBoolean: '为布尔值',
    isArray: '为数组'
  };

  const getLabel = (operator) => OPERATOR_LABELS[operator] || operator;

  return (
    <select value={operator} onChange={handleChange} className="mousetrap" data-testid="assertion-operator-select">
      {operators.map((operator) => (
        <option key={operator} value={operator}>
          {getLabel(operator)}
        </option>
      ))}
    </select>
  );
};

export default AssertionOperator;
