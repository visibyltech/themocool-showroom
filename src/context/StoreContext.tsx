import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { MIGRATED_CATEGORIES, MIGRATED_PRODUCTS } from '../data/migratedCatalog';
import { DEFAULT_SITE_SETTINGS } from '../data/storeDefaults';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { CartItem, PaymentGatewayConfig, Product, SiteSettings } from '../types';
import { useAuth } from './AuthContext';

interface StoreContextValue {
  products: Product[];
  categories: typeof MIGRATED_CATEGORIES;
  settings: SiteSettings;
  gatewayConfig: PaymentGatewayConfig;
  cart: CartItem[];
  cartCount: number;
  cartSubtotal: number;
  wishlistIds: Set<string>;
  isCartOpen: boolean;
  setIsCartOpen: (open: boolean) => void;
  addToCart: (product: Product, qty?: number) => void;
  updateCartQty: (productId: string, qty: number) => void;
  removeFromCart: (productId: string) => void;
  clearCart: () => void;
  toggleWishlist: (product: Product) => Promise<void>;
  reloadCatalog: () => Promise<void>;
  reloadSettings: () => Promise<void>;
  toast: string | null;
  showToast: (msg: string) => void;
}

const StoreContext = createContext<StoreContextValue | null>(null);

const CART_STORAGE_KEY = 'tsa_cart_v1';
const WISHLIST_STORAGE_KEY = 'tsa_wishlist_v1';

// The showroom storefront is intentionally limited to genuine Thermocool core appliance ranges.
const SHOWROOM_CATEGORY_META = [
  { slug: 'air-conditioner', name: 'Thermocool AC' },
  { slug: 'gas-cooker', name: 'Gas Cookers' },
  { slug: 'refrigerator', name: 'Refrigerators' },
  { slug: 'inverter-deep-freezer', name: 'Freezers' },
  { slug: 'tv-video', name: 'Televisions' },
] as const;
const SHOWROOM_CATEGORY_SLUGS = SHOWROOM_CATEGORY_META.map((category) => category.slug);

function normalizeShowroomProduct(product: Product): Product | null {
  const name = product.name.toLowerCase();
  let slug = product.categorySlug;
  if (/air conditioner|\bac\b|\d\s?hp\b|split air|standing air/.test(name)) slug = 'air-conditioner';
  else if (/gas cooker|gas burner|table gas|\bhob\b|standing cooker/.test(name)) slug = 'gas-cooker';
  else if (/television|\btv\b/.test(name)) slug = 'tv-video';
  else if (/refrigerator|\bfridge\b/.test(name)) slug = 'refrigerator';
  else if (/freezer|deep freeze/.test(name)) slug = 'inverter-deep-freezer';
  if (!SHOWROOM_CATEGORY_SLUGS.includes(slug as (typeof SHOWROOM_CATEGORY_SLUGS)[number])) return null;
  const category = SHOWROOM_CATEGORY_META.find((item) => item.slug === slug)!;
  return { ...product, category: category.name, categorySlug: category.slug, categories: [category.name] };
}

function filterShowroomProducts(items: Product[]): Product[] {
  const unique = new Map<string, Product>();
  for (const item of items) {
    const normalized = normalizeShowroomProduct(item);
    if (normalized) unique.set(normalized.id, normalized);
  }
  return Array.from(unique.values());
}

function getShowroomCategories(items: Product[]) {
  return SHOWROOM_CATEGORY_META.map((category, index) => ({
    id: 900 + index,
    name: category.name,
    slug: category.slug,
    count: items.filter((product) => product.categorySlug === category.slug).length,
    description: '',
  }));
}


export function StoreProvider({ children }: { children: React.ReactNode }) {
  const { user, authReady } = useAuth();
  const [products, setProducts] = useState<Product[]>(() => filterShowroomProducts(MIGRATED_PRODUCTS));
  const [settings, setSettings] = useState<SiteSettings>(DEFAULT_SITE_SETTINGS);
  const [gatewayConfig, setGatewayConfig] = useState<PaymentGatewayConfig>({
    paystackConfigured: false,
    paystackPublicKey: null,
    credablyConfigured: false,
    credablyApiUrl: 'https://api.credably.com/v1',
    bankTransferConfigured: true,
    paySmallSmallConfigured: true,
    minimumDepositPercent: 30,
  });
  const [cart, setCart] = useState<CartItem[]>(() => {
    try {
      const saved = localStorage.getItem(CART_STORAGE_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [wishlistIds, setWishlistIds] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem(WISHLIST_STORAGE_KEY);
      return new Set(saved ? JSON.parse(saved) : []);
    } catch {
      return new Set();
    }
  });
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3200);
  };

  useEffect(() => {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    } catch {
      // Ignore storage quota warnings
    }
  }, [cart]);

  const reloadCatalog = async () => {
    try {
      const snap = await getDocs(query(collection(db, 'products'), limit(300)));
      if (!snap.empty) {
        const dbMap = new Map<string, Product>();
        for (const p of MIGRATED_PRODUCTS) {
          dbMap.set(p.id, p);
        }
        for (const d of snap.docs) {
          const data = d.data() as Product;
          dbMap.set(d.id, { ...data, id: d.id });
        }
        setProducts(filterShowroomProducts(Array.from(dbMap.values())));
      } else {
        setProducts(filterShowroomProducts(MIGRATED_PRODUCTS));
      }
    } catch {
      // Keep migrated catalog active if offline
      setProducts(MIGRATED_PRODUCTS);
    }
  };

  const reloadSettings = async () => {
    try {
      const snap = await getDoc(doc(db, 'siteSettings', 'store'));
      if (snap.exists()) {
        setSettings({ ...DEFAULT_SITE_SETTINGS, ...(snap.data() as Partial<SiteSettings>) });
      }
    } catch {
      // Default settings remain active
    }
  };

  useEffect(() => {
    reloadCatalog();
    reloadSettings();
    fetch('/api/payments/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (cfg) setGatewayConfig(cfg);
      })
      .catch(() => {});
  }, []);

  // Load wishlist from Firestore when authenticated
  useEffect(() => {
    if (!authReady || !user) return;
    const path = `users/${user.uid}/wishlist`;
    getDocs(query(collection(db, path), limit(100)))
      .then((snap) => {
        const ids = new Set<string>(snap.docs.map((d) => d.id));
        setWishlistIds(ids);
      })
      .catch(() => {
        // Fallback to local wishlist if unverified
      });
  }, [authReady, user?.uid]);

  const addToCart = (product: Product, qty = 1) => {
    if (!product.inStock) {
      showToast(`${product.name} is currently out of stock.`);
      return;
    }
    setCart((prev) => {
      const existing = prev.find((item) => item.product.id === product.id);
      if (existing) {
        return prev.map((item) =>
          item.product.id === product.id
            ? { ...item, quantity: Math.min(99, item.quantity + qty) }
            : item
        );
      }
      return [...prev, { product, quantity: qty }];
    });
    showToast(`Added ${product.name} to cart`);
  };

  const updateCartQty = (productId: string, qty: number) => {
    if (qty <= 0) {
      removeFromCart(productId);
      return;
    }
    setCart((prev) =>
      prev.map((item) =>
        item.product.id === productId ? { ...item, quantity: Math.min(99, qty) } : item
      )
    );
  };

  const removeFromCart = (productId: string) => {
    setCart((prev) => prev.filter((item) => item.product.id !== productId));
  };

  const clearCart = () => setCart([]);

  const toggleWishlist = async (product: Product) => {
    const exists = wishlistIds.has(product.id);
    const next = new Set(wishlistIds);
    if (exists) next.delete(product.id);
    else next.add(product.id);
    setWishlistIds(next);
    try {
      localStorage.setItem(WISHLIST_STORAGE_KEY, JSON.stringify(Array.from(next)));
    } catch {
      // ignore
    }

    if (user) {
      const path = `users/${user.uid}/wishlist/${product.id}`;
      try {
        if (exists) {
          await deleteDoc(doc(db, 'users', user.uid, 'wishlist', product.id));
        } else {
          await setDoc(doc(db, 'users', user.uid, 'wishlist', product.id), {
            productId: product.id,
            productName: product.name.slice(0, 300),
            price: product.price,
            image: (product.images[0] || '').slice(0, 500),
            createdAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    }
    showToast(exists ? 'Removed from wishlist' : 'Saved to wishlist');
  };

  const cartCount = useMemo(() => cart.reduce((sum, item) => sum + item.quantity, 0), [cart]);
  const cartSubtotal = useMemo(
    () => cart.reduce((sum, item) => sum + item.product.price * item.quantity, 0),
    [cart]
  );

  return (
    <StoreContext.Provider
      value={{
        products,
        categories: getShowroomCategories(products),
        settings,
        gatewayConfig,
        cart,
        cartCount,
        cartSubtotal,
        wishlistIds,
        isCartOpen,
        setIsCartOpen,
        addToCart,
        updateCartQty,
        removeFromCart,
        clearCart,
        toggleWishlist,
        reloadCatalog,
        reloadSettings,
        toast,
        showToast,
      }}
    >
      {children}
    </StoreContext.Provider>
  );
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
