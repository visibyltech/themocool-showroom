import React from 'react';
import { MapPin, Phone, Mail, Clock } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { AppRoute } from './Navbar';

export function Footer({ navigate }: { navigate: (r: AppRoute) => void }) {
  const { settings, categories } = useStore();

  return (
    <footer className="bg-[#0F172A] text-slate-300 border-t border-slate-800 mt-20">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-14 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-10">
        {/* Brand Column */}
        <div className="space-y-4">
          <img
            src="/migrated/brand/thermocool-logo-white.png"
            alt="Thermocool Showroom Abuja"
            className="h-9 w-auto object-contain"
            referrerPolicy="no-referrer"
          />
          <p className="text-sm text-slate-400 leading-relaxed">
            Authorized Haier Thermocool Showroom in Abuja. Genuine home & commercial appliances engineered for Nigeria for over 40 years, backed by official warranty.
          </p>
          <div className="flex items-center gap-4 pt-1 text-xs font-medium">
            <a
              href="https://www.facebook.com/share/1BayQdPY5C/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-300 hover:text-white underline underline-offset-4"
            >
              Facebook
            </a>
            <a
              href={`https://wa.me/${settings.whatsappNumber}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-300 hover:text-white underline underline-offset-4"
            >
              WhatsApp
            </a>
          </div>
        </div>

        {/* Categories */}
        <div>
          <h3 className="font-display text-sm font-semibold text-white mb-4">Appliance Categories</h3>
          <ul className="space-y-2 text-sm">
            {categories.slice(0, 8).map((cat) => (
              <li key={cat.slug}>
                <button
                  type="button"
                  onClick={() => navigate({ page: 'shop', category: cat.slug })}
                  className="text-slate-400 hover:text-white transition-colors text-left"
                >
                  {cat.name}
                </button>
              </li>
            ))}
          </ul>
        </div>

        {/* Store & Customer Care */}
        <div>
          <h3 className="font-display text-sm font-semibold text-white mb-4">Customer & Payments</h3>
          <ul className="space-y-2 text-sm">
            <li>
              <button
                type="button"
                onClick={() => navigate({ page: 'shop' })}
                className="text-slate-400 hover:text-white transition-colors"
              >
                Shop All Products
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => navigate({ page: 'account', tab: 'orders' })}
                className="text-slate-400 hover:text-white transition-colors"
              >
                Track Your Order
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => navigate({ page: 'account', tab: 'paysmallsmall' })}
                className="text-slate-400 hover:text-white transition-colors"
              >
                PaySmallSmall Instalments
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => navigate({ page: 'checkout' })}
                className="text-slate-400 hover:text-white transition-colors"
              >
                Credably Buy Now, Pay Later
              </button>
            </li>
          </ul>
        </div>

        {/* Abuja Showroom Contact */}
        <div className="space-y-3 text-sm">
          <h3 className="font-display text-sm font-semibold text-white mb-4">Wuse 2 Showroom</h3>
          <div className="flex items-start gap-2.5 text-slate-400">
            <MapPin className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />
            <span>{settings.showroomAddress}</span>
          </div>
          <div className="flex items-start gap-2.5 text-slate-400">
            <Phone className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />
            <span className="tabular-nums">{settings.supportPhones.join(' · ')}</span>
          </div>
          <div className="flex items-center gap-2.5 text-slate-400">
            <Mail className="w-4 h-4 text-[#38BDF8] shrink-0" />
            <a href={`mailto:${settings.supportEmail}`} className="hover:text-white">
              {settings.supportEmail}
            </a>
          </div>
          <div className="flex items-center gap-2.5 text-slate-400">
            <Clock className="w-4 h-4 text-[#38BDF8] shrink-0" />
            <span>Mon – Sat: 8:30 AM – 6:00 PM</span>
          </div>
        </div>
      </div>

      <div className="border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400">
          <p>© {new Date().getFullYear()} Thermocool Showroom Abuja. Authorized Haier Thermocool Retailer.</p>
          <p>Paystack · Bank Transfer · Credably BNPL · PaySmallSmall (30% Min. Deposit)</p>
        </div>
      </div>
    
      <div className="mt-6 border-t border-white/10 pt-4 text-center text-[11px] text-slate-500">
        Proudly developed by <a href="https://visibyltechnologies.biz" target="_blank" rel="noopener noreferrer" className="font-semibold text-slate-400 transition-colors hover:text-white">Visibyl Technologies</a>
      </div>
</footer>
  );
}
