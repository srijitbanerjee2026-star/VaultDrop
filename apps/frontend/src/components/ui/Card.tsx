import React from 'react';

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
}

export const Card: React.FC<CardProps> = ({ children, className = '', ...rest }) => (
  <div className={`rounded-2xl border border-vault-border bg-vault-surface shadow-card ${className}`} {...rest}>
    {children}
  </div>
);
