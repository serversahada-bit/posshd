'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import {
    type LucideIcon,
    LayoutDashboard,
    ShoppingCart, 
    CheckSquare, 
    PackageOpen, 
    Package, 
    Tag, 
    UserCircle, 
    Globe, 
    Gift, 
    Layers, 
    Truck, 
    Banknote, 
    Plane,
    Plus,
    Warehouse,
    CreditCard,
    UserCog,
    Activity,
    ChevronDown,
    X,
    LogOut,
    Settings,
    Database,
    Wallet,
    KeyRound,
    Store
} from 'lucide-react';

type NavItemProps = {
  href: string;
  icon: LucideIcon;
  label: string;
  active: boolean;
  count?: number;
};

type SubmenuItemProps = {
  href: string;
  label: string;
  active: boolean;
};

function NavItem({ href, icon: Icon, label, active, count }: NavItemProps) {
  return (
    <Link href={href} className={`sidebar__link ${active ? 'sidebar__link--active' : ''} flex items-center justify-between`}>
      <span className="sidebar__label-wrap">
        <Icon className="sidebar__icon" size={18} strokeWidth={1.9} />
        <span className="sidebar__link-text">{label}</span>
      </span>
      {count !== undefined && count > 0 && (
        <span className="bg-red-100 text-red-600 text-xs font-bold px-1.5 py-0.5 rounded">
          {count}
        </span>
      )}
    </Link>
  );
}

function SubmenuItem({ href, label, active, count }: SubmenuItemProps & { count?: number }) {
  return (
    <Link href={href} className={`sidebar__sublink ${active ? 'sidebar__sublink--active' : ''} flex items-center justify-between`}>
      <span>{label}</span>
      {count !== undefined && count > 0 && (
        <span className="bg-red-100 text-red-600 text-xs font-bold px-1.5 py-0.5 rounded">
          {count}
        </span>
      )}
    </Link>
  );
}

export default function Sidebar({ isOpen = false, onClose = () => {} }: { isOpen?: boolean, onClose?: () => void }) {
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const [openSubmenu, setOpenSubmenu] = useState<string | null>(null);
  const [problemCount, setProblemCount] = useState(0);

  const fetchProblemCount = useCallback(async () => {
    try {
      const res = await fetch('/api/olahan?status=problem', { cache: 'no-store' });
      const json = await res.json();
      if (json.status === 'success' && json.data) {
        setProblemCount(json.data.length);
      }
    } catch (err) {
      console.error('Failed to fetch problem count:', err);
    }
  }, []);

  useEffect(() => {
    void fetchProblemCount();
  }, [fetchProblemCount, pathname]);

  // Close sidebar on route change on mobile
  useEffect(() => {
    onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const roleInitial = user?.name?.charAt(0)?.toUpperCase() || 'A';
  const userRole = user?.role ?? '';
  const permissions = user?.permissions ?? [];

  const hasAccess = (menuKey: string) => {
    if (userRole === 'admin' || userRole === 'owner') return true;
    const roleMapping: Record<string, string[]> = {
      'dashboard': ['finance', 'cs', 'cs_crm', 'warehouse'],
      'buat_pesanan': ['cs', 'cs_crm'],
      'produk': ['warehouse'],
      'pembelian_terbaru': ['finance'],
      'olahan': ['finance'],
    };
    if (roleMapping[menuKey]?.includes(userRole)) return true;
    return permissions.includes(menuKey);
  };

  const toggleSubmenu = (menu: string) => {
    setOpenSubmenu(openSubmenu === menu ? null : menu);
  };

  const isPesananActive = ['/buat_pesanan', '/buat_pesanan_cso', '/buat_pesanan_crm', '/buat_pesanan_endorse', '/buat_pesanan_resend', '/import_pesanan', '/orders'].includes(pathname);
  const isDataPesananActive = pathname === '/olahan';
  const isDataLengkapActive = pathname === '/data_lengkap_customer';
  const isGudangActive = ['/setting_gudang', '/stok_produk', '/stok_hadiah'].includes(pathname) || pathname.startsWith('/inventori');
  const isPembayaranActive = ['/setting_payment', '/setting_no_payment'].includes(pathname);
  const isMarketplaceActive = ['/data_marketplace', '/import_marketplace'].includes(pathname);
  const isValidasiActive = ['/validasi_pembayaran', '/reconsil_cod'].includes(pathname);

  const hasPengaturanAccess = hasAccess('produk') || hasAccess('promo') || hasAccess('advertiser') || hasAccess('sumber_iklan') || hasAccess('hadiah') || hasAccess('bundling') || hasAccess('biaya_ongkir') || hasAccess('penambahan_ekspedisi') || hasAccess('penambahan_ongkir') || hasAccess('gudang') || hasAccess('pembayaran') || hasAccess('scalev');

  return (
    <>
      <div 
        className={`sidebar__overlay ${isOpen ? 'sidebar__overlay--open' : ''}`} 
        onClick={onClose}
        aria-hidden="true"
      />

      <aside 
        className={`sidebar ${isOpen ? 'sidebar--open' : ''}`} 
      >
        <div className="sidebar__header">
            <div className="sidebar__brand">
                <div className="sidebar__brand-mark">
                    <Image src="/app-logo.png" alt="GreatSales logo" fill className="sidebar__brand-image" sizes="40px" />
                </div>
                <div>
                    <h2 className="sidebar__brand-title">GreatSales</h2>
                    <p className="sidebar__brand-subtitle">Sales System</p>
                </div>
            </div>
            <button onClick={onClose} className="sidebar__close">
               <X size={20} />
            </button>
        </div>

        <nav className="sidebar__nav custom-scrollbar">
            <div className="sidebar__section">
                <p className="sidebar__section-title">Menu Utama</p>
                <div className="sidebar__list">

                {hasAccess('dashboard') && <NavItem href="/dashboard" icon={LayoutDashboard} label="Dashboard" active={pathname === '/dashboard'} />}
                {hasAccess('rekap_harian') && <NavItem href="/rekap_harian" icon={Wallet} label="Rekap Harian" active={pathname === '/rekap_harian'} />}
                {hasAccess('scalev') && <NavItem href="/data_scalev" icon={Database} label="Data Scalev" active={pathname === '/data_scalev'} />}
                {hasAccess('dashboard') && <NavItem href="/landing-page" icon={Globe} label="Landing Page" active={pathname === '/landing-page'} />}

                {hasAccess('buat_pesanan') && (
                <div>
                    <button 
                      className={`sidebar__toggle ${(isPesananActive || openSubmenu === 'pesanan') ? 'sidebar__toggle--active' : ''}`} 
                      onClick={() => toggleSubmenu('pesanan')}
                    >
                        <span className="sidebar__label-wrap">
                            <ShoppingCart className="sidebar__icon" size={18} strokeWidth={1.9} />
                            <span className="sidebar__link-text">Buat Pesanan</span>
                        </span>
                        <ChevronDown className={`sidebar__chevron ${(isPesananActive || openSubmenu === 'pesanan') ? 'sidebar__chevron--open' : ''}`} size={16} />
                    </button>
                    
                    <div className={`sidebar__submenu ${(isPesananActive || openSubmenu === 'pesanan') ? '' : 'sidebar__submenu--closed'}`}>
                        <SubmenuItem href="/buat_pesanan" label="Akuisisi" active={pathname === '/buat_pesanan' || pathname === '/orders'} />
                        <SubmenuItem href="/buat_pesanan_cso" label="CSO" active={pathname === '/buat_pesanan_cso'} />
                        <SubmenuItem href="/buat_pesanan_crm" label="CRM" active={pathname === '/buat_pesanan_crm'} />
                        <SubmenuItem href="/buat_pesanan_endorse" label="Endorse" active={pathname === '/buat_pesanan_endorse'} />
                        <SubmenuItem href="/buat_pesanan_resend" label="Resend" active={pathname === '/buat_pesanan_resend'} />
                        <SubmenuItem href="/import_pesanan" label="Import Excel" active={pathname === '/import_pesanan'} />
                    </div>
                </div>
                )}

                {hasAccess('validasi_fat') && (
                <div>
                    <button
                      className={`sidebar__toggle ${(isValidasiActive || openSubmenu === 'validasi') ? 'sidebar__toggle--active' : ''}`}
                      onClick={() => toggleSubmenu('validasi')}
                    >
                        <span className="sidebar__label-wrap">
                            <CheckSquare className="sidebar__icon" size={18} strokeWidth={1.9} />
                            <span className="sidebar__link-text">Validasi FAT</span>
                        </span>
                        <ChevronDown className={`sidebar__chevron ${(isValidasiActive || openSubmenu === 'validasi') ? 'sidebar__chevron--open' : ''}`} size={16} />
                    </button>

                    <div className={`sidebar__submenu ${(isValidasiActive || openSubmenu === 'validasi') ? '' : 'sidebar__submenu--closed'}`}>
                        <SubmenuItem href="/validasi_pembayaran" label="Validasi FAT" active={pathname === '/validasi_pembayaran'} />
                        <SubmenuItem href="/reconsil_cod" label="Data Reconsil COD" active={pathname === '/reconsil_cod'} />
                    </div>
                </div>
                )}
                {hasAccess('olahan') && <NavItem href="/olahan" icon={PackageOpen} label="Data Pesanan" active={isDataPesananActive} count={problemCount} />}
                {hasAccess('olahan') && <NavItem href="/data_lengkap_customer" icon={PackageOpen} label="Data Lengkap" active={isDataLengkapActive} count={problemCount} />}

                {hasAccess('marketplace') && (
                <div>
                    <button
                      className={`sidebar__toggle ${(isMarketplaceActive || openSubmenu === 'marketplace') ? 'sidebar__toggle--active' : ''}`}
                      onClick={() => toggleSubmenu('marketplace')}
                    >
                        <span className="sidebar__label-wrap">
                            <Store className="sidebar__icon" size={18} strokeWidth={1.9} />
                            <span className="sidebar__link-text">Marketplace</span>
                        </span>
                        <ChevronDown className={`sidebar__chevron ${(isMarketplaceActive || openSubmenu === 'marketplace') ? 'sidebar__chevron--open' : ''}`} size={16} />
                    </button>

                    <div className={`sidebar__submenu ${(isMarketplaceActive || openSubmenu === 'marketplace') ? '' : 'sidebar__submenu--closed'}`}>
                        <SubmenuItem href="/data_marketplace" label="Data Marketplace" active={pathname === '/data_marketplace'} />
                        <SubmenuItem href="/import_marketplace" label="Import Marketplace" active={pathname === '/import_marketplace'} />
                    </div>
                </div>
                )}
                </div>
            </div>

            {hasPengaturanAccess && (
            <div className="sidebar__section">
                <p className="sidebar__section-title">Pengaturan</p>
                <div className="sidebar__list">

                {hasAccess('produk') && <NavItem href="/products" icon={Package} label="Produk" active={pathname === '/products'} />}
                {hasAccess('promo') && <NavItem href="/promo" icon={Tag} label="Promo" active={pathname === '/promo'} />}
                {hasAccess('advertiser') && <NavItem href="/advertiser" icon={UserCircle} label="Advertiser" active={pathname === '/advertiser'} />}
                {hasAccess('sumber_iklan') && <NavItem href="/ad_source" icon={Globe} label="Sumber Iklan" active={pathname === '/ad_source'} />}
                {hasAccess('hadiah') && <NavItem href="/gifts" icon={Gift} label="Hadiah" active={pathname === '/gifts'} />}
                {hasAccess('bundling') && <NavItem href="/bundling" icon={Layers} label="Bundling" active={pathname === '/bundling'} />}
                {hasAccess('biaya_ongkir') && <NavItem href="/pengaturan_ongkir" icon={Truck} label="Pengaturan Ongkir" active={pathname === '/pengaturan_ongkir'} />}
                {hasAccess('biaya_ongkir') && <NavItem href="/biaya_ongkir" icon={Banknote} label="Biaya Ongkir" active={pathname === '/biaya_ongkir'} />}
                {hasAccess('penambahan_ekspedisi') && <NavItem href="/penambahan_ekspedisi" icon={Plane} label="Penambahan Ekspedisi" active={pathname === '/penambahan_ekspedisi'} />}
                {hasAccess('penambahan_ongkir') && <NavItem href="/penambahan_ongkir" icon={Plus} label="Penambahan Ongkir" active={pathname === '/penambahan_ongkir'} />}

                {hasAccess('gudang') && (
                <div>
                    <button 
                      className={`sidebar__toggle ${(isGudangActive || openSubmenu === 'gudang') ? 'sidebar__toggle--active' : ''}`} 
                      onClick={() => toggleSubmenu('gudang')}
                    >
                        <span className="sidebar__label-wrap">
                            <Warehouse className="sidebar__icon" size={18} strokeWidth={1.9} />
                            <span className="sidebar__link-text">Gudang</span>
                        </span>
                        <ChevronDown className={`sidebar__chevron ${(isGudangActive || openSubmenu === 'gudang') ? 'sidebar__chevron--open' : ''}`} size={16} />
                    </button>
                    
                    <div className={`sidebar__submenu ${(isGudangActive || openSubmenu === 'gudang') ? '' : 'sidebar__submenu--closed'}`}>
                        <SubmenuItem href="/setting_gudang" label="Setting Gudang" active={pathname === '/setting_gudang'} />
                        <SubmenuItem href="/stok_produk" label="Stok Produk" active={pathname === '/stok_produk'} />
                        <SubmenuItem href="/stok_hadiah" label="Stok Hadiah" active={pathname === '/stok_hadiah'} />
                        <SubmenuItem href="/inventori" label="Inventori" active={pathname === '/inventori'} />
                    </div>
                </div>
                )}

                {hasAccess('scalev') && (
                <div>
                    <button
                      className={`sidebar__toggle ${(pathname.startsWith('/setting_scalev') || pathname.startsWith('/scalev_ubah_status') || pathname.startsWith('/scalev_bundling') || pathname.startsWith('/pos_to_scalev') || openSubmenu === 'scalev') ? 'sidebar__toggle--active' : ''}`}
                      onClick={() => toggleSubmenu('scalev')}
                    >
                        <span className="sidebar__label-wrap">
                            <Settings className="sidebar__icon" size={18} strokeWidth={1.9} />
                            <span className="sidebar__link-text">Scalev</span>
                        </span>
                        <ChevronDown className={`sidebar__chevron ${(pathname.startsWith('/setting_scalev') || pathname.startsWith('/scalev_ubah_status') || pathname.startsWith('/scalev_bundling') || pathname.startsWith('/pos_to_scalev') || openSubmenu === 'scalev') ? 'sidebar__chevron--open' : ''}`} size={16} />
                    </button>

                    <div className={`sidebar__submenu ${(pathname.startsWith('/setting_scalev') || pathname.startsWith('/scalev_ubah_status') || pathname.startsWith('/scalev_bundling') || pathname.startsWith('/pos_to_scalev') || openSubmenu === 'scalev') ? '' : 'sidebar__submenu--closed'}`}>
                        <SubmenuItem href="/setting_scalev" label="Pengaturan API" active={pathname === '/setting_scalev'} />
                        <SubmenuItem href="/scalev_ubah_status" label="Ubah Status Pesanan" active={pathname === '/scalev_ubah_status'} />
                        <SubmenuItem href="/scalev_bundling" label="Daftar Bundling" active={pathname === '/scalev_bundling'} />
                        <SubmenuItem href="/pos_to_scalev" label="POS to Scalev" active={pathname === '/pos_to_scalev'} />
                    </div>
                </div>
                )}

                {hasAccess('pembayaran') && (
                <div>
                    <button 
                      className={`sidebar__toggle ${(isPembayaranActive || openSubmenu === 'pembayaran') ? 'sidebar__toggle--active' : ''}`} 
                      onClick={() => toggleSubmenu('pembayaran')}
                    >
                        <span className="sidebar__label-wrap">
                            <CreditCard className="sidebar__icon" size={18} strokeWidth={1.9} />
                            <span className="sidebar__link-text">Pembayaran</span>
                        </span>
                        <ChevronDown className={`sidebar__chevron ${(isPembayaranActive || openSubmenu === 'pembayaran') ? 'sidebar__chevron--open' : ''}`} size={16} />
                    </button>
                    
                    <div className={`sidebar__submenu ${(isPembayaranActive || openSubmenu === 'pembayaran') ? '' : 'sidebar__submenu--closed'}`}>
                        <SubmenuItem href="/setting_payment" label="Payment" active={pathname === '/setting_payment'} />
                        <SubmenuItem href="/setting_no_payment" label="No Payment" active={pathname === '/setting_no_payment'} />
                    </div>
                </div>
                )}
                </div>
            </div>
            )}

            {(userRole === 'admin' || userRole === 'owner') && (
            <div className="sidebar__section">
                <p className="sidebar__section-title">Administrator</p>
                <div className="sidebar__list">
                <NavItem href="/manajemen_user" icon={UserCog} label="Manajemen User" active={pathname === '/manajemen_user'} />
                <NavItem href="/logs" icon={Activity} label="Log Aktivitas" active={pathname === '/logs'} />
                <NavItem href="/setting_api_key" icon={KeyRound} label="API Key" active={pathname === '/setting_api_key'} />
                </div>
            </div>
            )}
        </nav>

        <div className="sidebar__footer">
            <div className="sidebar__user">
                <Link href="/profil" className="sidebar__user-link" title="Profil Saya">
                    <div className="sidebar__avatar">
                        {user?.photo_url ? (
                          <Image src={user.photo_url} alt={user.name || 'User'} fill unoptimized className="sidebar__avatar-image" sizes="40px" />
                        ) : (
                          roleInitial
                        )}
                    </div>
                    <div className="sidebar__user-body">
                        <p className="sidebar__user-name">{user?.name || 'User'}</p>
                        <p className="sidebar__user-role">{userRole || 'Role'}</p>
                    </div>
                </Link>
                <button onClick={logout} className="sidebar__logout" title="Logout">
                    <LogOut size={16} strokeWidth={2.5} />
                </button>
            </div>
        </div>
    </aside>
    </>
  );
}




