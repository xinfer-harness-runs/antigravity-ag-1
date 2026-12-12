import React from 'react';
import { TEXT, type Lang } from '../i18n.js';

interface NavBarProps {
  lang: Lang;
  onToggleLang: () => void;
  buildLabel: string;
  onNavigate: (path: string) => void;
}

export const NavBar: React.FC<NavBarProps> = ({ lang, onToggleLang, buildLabel, onNavigate }) => {
  const t = TEXT[lang];

  const handleLink = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onNavigate(path);
  };

  return (
    <header className="navbar">
      <div className="navbar-left">
        <a href="/" className="brand-link" onClick={(e) => handleLink(e, '/')}>
          <span className="brand-square" aria-hidden="true">
            ♣
          </span>
          <span className="brand-name">{t.brand}</span>
        </a>
        {buildLabel ? <span className="build-label">{buildLabel.toLowerCase()}</span> : null}
      </div>
      <div className="navbar-right">
        <a href="/about" className="nav-about-link" onClick={(e) => handleLink(e, '/about')}>
          {t.about}
        </a>
        <button type="button" className="lang-button" onClick={onToggleLang}>
          {t.langSwitch}
        </button>
      </div>
    </header>
  );
};
