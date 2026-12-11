import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Package,
  ShoppingCart,
  Users,
  CreditCard,
  CalendarClock,
  Settings,
  Upload,
  Plus,
  Download,
  CheckCircle2,
  Lock,
  Trash2,
  Search,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { formatNaira } from '../data/storeDefaults';
import {
  Order,
  PaySmallSmallPlan,
  PaymentTransaction,
  Product,
  SiteSettings,
  UserProfile,
} from '../types';

export function AdminDashboard() {
  const { user, isAdmin, getIdToken } = useAuth();
  const { products, categories, settings, reloadCatalog, reloadSettings, showToast } = useStore();

  const [tab, setTab] = useState<
    'analytics' | 'products' | 'orders' | 'payments' | 'paysmallsmall' | 'customers' | 'settings'
  >('analytics');

  const [orders, setOrders] = useState<Order[]>([]);
  const [plans, setPlans] = useState<PaySmallSmallPlan[]>([]);
  const [transactions, setTransactions] = useState<PaymentTransaction[]>([]);
  const [customers, setCustomers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(false);

  // Products search & editor
  const [prodSearch, setProdSearch] = useState('');
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  // Order filter
  const [orderFilter, setOrderFilter] = useState<string>('all');

  // Settings form
  const [settingsForm, setSettingsForm] = useState<SiteSettings>(settings);

  useEffect(() => {
    setSettingsForm(settings);
  }, [settings]);

  const loadAdminData = async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const [ordSnap, planSnap, txSnap, usrSnap] = await Promise.all([
        getDocs(query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(100))),
        getDocs(query(collection(db, 'paySmallSmallPlans'), orderBy('createdAt', 'desc'), limit(100))),
        getDocs(query(collection(db, 'transactions'), orderBy('createdAt', 'desc'), limit(100))),
        getDocs(query(collection(db, 'users'), limit(100))),
      ]);
      setOrders(ordSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Order, 'id'>) })));
      setPlans(
        planSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PaySmallSmallPlan, 'id'>) }))
      );
      setTransactions(
        txSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PaymentTransaction, 'id'>) }))
      );
      setCustomers(usrSnap.docs.map((d) => ({ ...(d.data() as UserProfile) })));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'admin_collections');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAdminData();
  }, [isAdmin]);

  const metrics = useMemo(() => {
    const paidOrders = orders.filter((o) => o.paymentStatus === 'paid');
    const revenue = paidOrders.reduce((s, o) => s + o.total, 0);
    const pendingOrders = orders.filter(
      (o) => o.paymentStatus === 'pending' || o.paymentStatus === 'awaiting_verification'
    ).length;
    const outOfStock = products.filter((p) => !p.inStock || p.stockQuantity <= 0).length;
    const pssOutstanding = plans.reduce((s, p) => s + p.outstandingBalance, 0);
    const credablyCount = transactions.filter((t) => t.gateway === 'credably').length;
    return { revenue, pendingOrders, outOfStock, pssOutstanding, credablyCount };
  }, [orders, products, plans, transactions]);

  const handleClearTestRecords = async () => {
    const total = orders.length + plans.length + transactions.length;
    if (!total) {
      showToast('There are no order or payment records to clear.');
      return;
    }
    if (!window.confirm('Permanently delete ALL orders, PaySmallSmall plans and payment records? Products, stock, categories and customer accounts will NOT be touched.')) return;
    setLoading(true);
    try {
      // Remove nested instalment-payment documents before their parent plans.
      for (const plan of plans) {
        const payments = await getDocs(collection(db, \`paySmallSmallPlans/\${plan.id}/payments\`));
        await Promise.all(payments.docs.map((payment) => deleteDoc(payment.ref)));
      }
      const clearCollection = async (name: 'orders' | 'paySmallSmallPlans' | 'transactions') => {
        while (true) {
          const snapshot = await getDocs(query(collection(db, name), limit(400)));
          if (snapshot.empty) break;
          await Promise.all(snapshot.docs.map((entry) => deleteDoc(entry.ref)));
        }
      };
      await clearCollection('transactions');
      await clearCollection('paySmallSmallPlans');
      await clearCollection('orders');
      setOrders([]);
      setPlans([]);
      setTransactions([]);
      await loadAdminData();
      showToast('All test orders, PaySmallSmall plans and payment records have been cleared. Products were preserved.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'orders/paySmallSmallPlans/transactions');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    try {
      const id =
        editingProduct.id ||
        `prod_${Date.now()}_${editingProduct.slug.replace(/[^a-zA-Z0-9_-]/g, '')}`;
      await setDoc(doc(db, 'products', id), {
        ...editingProduct,
        id,
      });
      setEditingProduct(null);
      await reloadCatalog();
      showToast('Product saved successfully.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'products');
    }
  };

  const handleUploadImages = async (files: FileList | File[]) => {
    if (!editingProduct) return;
    const selected = Array.from(files);
    const remaining = Math.max(0, 3 - editingProduct.images.length);
    if (!selected.length) return;
    if (selected.length > remaining) {
      showToast(`You can add up to 3 images per product. You can add ${remaining} more.`);
      return;
    }

    const allowed = selected.filter((file) => {
      const validType = ['image/png', 'image/jpeg', 'image/webp'].includes(file.type);
      if (!validType || file.size > 5 * 1024 * 1024) {
        showToast(`${file.name}: choose PNG, JPG or WebP images up to 5 MB each.`);
        return false;
      }
      return true;
    });
    if (!allowed.length) return;

    const compressForUpload = async (file: File): Promise<{ blob: Blob; filename: string }> => {
      const bitmap = await createImageBitmap(file);
      const maxDimension = 1400;
      const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d');
      if (!context) {
        bitmap.close();
        throw new Error('Your browser could not prepare this image. Please try another photo.');
      }
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();

      let blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.72));
      if (!blob) {
        blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.70));
      }
      if (!blob) throw new Error(`Could not optimize ${file.name}. Please try another image.`);
      if (blob.size > 2.5 * 1024 * 1024) throw new Error(`${file.name}: the optimized image is still larger than 2.5 MB. Please choose a smaller photo.`);

      const extension = blob.type === 'image/webp' ? 'webp' : 'jpg';
      return { blob, filename: file.name.replace(/\.[^.]+$/, '') + '.' + extension };
    };

    try {
      const token = await getIdToken();
      const uploaded: string[] = [];
      for (const file of allowed) {
        const prepared = await compressForUpload(file);
        const productId = editingProduct.id || `draft_${editingProduct.slug || Date.now()}`;
        const resp = await fetch('/api/admin/upload-image', {
          method: 'PUT',
          headers: {
            'Content-Type': prepared.blob.type,
            Authorization: `Bearer ${token}`,
            'X-Product-Id': productId,
            'X-File-Name': prepared.filename,
          },
          body: prepared.blob,
        });
        const raw = await resp.text();
        let data: { url?: string; error?: string };
        try {
          data = JSON.parse(raw);
        } catch {
          throw new Error(`Image upload service returned a non-JSON response (HTTP ${resp.status}): ${raw.replace(/<[^>]*>/g, ' ').replace(/\\s+/g, ' ').trim().slice(0, 180)}`);
        }
        if (!resp.ok) throw new Error(data.error || `Upload failed (HTTP ${resp.status}).`);
        if (!data.url) throw new Error('Upload completed without returning an image URL.');
        uploaded.push(data.url);
      }
      setEditingProduct((current) => current ? {
        ...current,
        images: [...current.images, ...uploaded].slice(0, 3),
      } : current);
      showToast(`${uploaded.length} product image${uploaded.length === 1 ? '' : 's'} uploaded to Cloudflare.`);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Image upload error');
    }
  };

  const handleUpdateOrder = async (
    order: Order,
    updates: Partial<Pick<Order, 'orderStatus' | 'paymentStatus' | 'deliveryReleaseBlocked'>>
  ) => {
    // Enforce PaySmallSmall 100% payment rule even for admin releases
    if (order.paymentMethod === 'paysmallsmall' && updates.deliveryReleaseBlocked === false) {
      const matchingPlan = plans.find((p) => p.orderId === order.id);
      if (matchingPlan && matchingPlan.outstandingBalance > 0) {
        showToast(
          `Blocked: PaySmallSmall balance of ${formatNaira(matchingPlan.outstandingBalance)} must be 100% paid before release.`
        );
        return;
      }
    }
    try {
      await updateDoc(doc(db, 'orders', order.id), {
        ...updates,
        updatedAt: serverTimestamp(),
      });
      await loadAdminData();
      showToast(`Order #${order.orderNumber} updated.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${order.id}`);
    }
  };

  const handleApprovePaySmallSmallPayment = async (plan: PaySmallSmallPlan, creditAmount: number) => {
    const nextPaid = Math.min(plan.totalAmount, plan.amountPaid + creditAmount);
    const nextBalance = Math.max(0, plan.totalAmount - nextPaid);
    const fullyPaid = nextBalance === 0;
    try {
      await updateDoc(doc(db, 'paySmallSmallPlans', plan.id), {
        amountPaid: nextPaid,
        outstandingBalance: nextBalance,
        status: fullyPaid ? 'completed' : 'active',
        releaseEligible: fullyPaid,
        updatedAt: serverTimestamp(),
      });
      if (fullyPaid) {
        await updateDoc(doc(db, 'orders', plan.orderId), {
          paymentStatus: 'paid',
          orderStatus: 'confirmed',
          deliveryReleaseBlocked: false,
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(doc(db, 'orders', plan.orderId), {
          paymentStatus: 'partial',
          updatedAt: serverTimestamp(),
        });
      }
      await loadAdminData();
      showToast(
        fullyPaid
          ? 'Plan 100% completed! Order unlocked for delivery.'
          : `Credited ${formatNaira(creditAmount)} to PaySmallSmall plan.`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `paySmallSmallPlans/${plan.id}`);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await setDoc(doc(db, 'siteSettings', 'store'), {
        ...settingsForm,
        updatedAt: serverTimestamp(),
      });
      await reloadSettings();
      showToast('Store settings saved.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'siteSettings/store');
    }
  };

  const handleDownloadBackup = async () => {
    try {
      const token = await getIdToken();
      const resp = await fetch('/api/admin/backup-export', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await resp.json();
      const blob = new Blob([JSON.stringify({ ...data, orders, plans, transactions }, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `thermocool-abuja-backup-${new Date().toISOString().split('T')[0]}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      showToast('Backup export failed.');
    }
  };

  if (!user || !isAdmin) {
    return (
      <main className="max-w-xl mx-auto px-4 py-16 text-center">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 space-y-3">
          <Lock className="w-10 h-10 text-[#004A99] mx-auto" />
          <h1 className="font-display text-xl font-bold text-slate-900">Administrator Access Only</h1>
          <p className="text-sm text-slate-600">
            Sign in with the authorized administrator email and password to manage inventory, orders, Paystack and bank-transfer payments, PaySmallSmall plans, and showroom settings.
          </p>
        </div>
      </main>
    );
  }

  const filteredProducts = products.filter((p) => {
    if (!prodSearch.trim()) return true;
    const q = prodSearch.toLowerCase();
    return (
      p.name.toLowerCase().includes(q) ||
      p.sku.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q)
    );
  });

  const filteredOrders =
    orderFilter === 'all' ? orders : orders.filter((o) => o.paymentStatus === orderFilter);

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-10">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-6 mb-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-[#004A99] mb-1">
            Showroom Operations Console
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900">
            Admin Dashboard
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleClearTestRecords}
            className="inline-flex items-center gap-1.5 px-4 py-2 border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold rounded-lg hover:bg-rose-100"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear Test Orders & Payments</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadBackup}
            className="inline-flex items-center gap-1.5 px-4 py-2 border border-slate-200 bg-white text-xs font-semibold rounded-lg hover:border-slate-900"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Backup</span>
          </button>
        </div>
      </div>

      {/* Admin Nav Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-4 mb-6">
        {[
          { id: 'analytics', label: 'Analytics', icon: BarChart3 },
          { id: 'products', label: `Products (${products.length})`, icon: Package },
          { id: 'orders', label: `Orders (${orders.length})`, icon: ShoppingCart },
          { id: 'payments', label: `Payments & Credably (${transactions.length})`, icon: CreditCard },
          { id: 'paysmallsmall', label: `PaySmallSmall (${plans.length})`, icon: CalendarClock },
          { id: 'customers', label: `Customers (${customers.length})`, icon: Users },
          { id: 'settings', label: 'Banners & Settings', icon: Settings },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id as typeof tab)}
            className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              tab === id
                ? 'bg-[#004A99] text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:border-slate-900'
            }`}
          >
            <Icon className="w-4 h-4" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {loading && <p className="text-xs text-slate-500 mb-4">Refreshing dashboard data...</p>}

      {/* ANALYTICS TAB */}
      {tab === 'analytics' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <p className="text-xs text-slate-500 mb-1">Verified Revenue</p>
              <p className="font-display text-2xl font-bold text-slate-900 tabular-nums">
                {formatNaira(metrics.revenue)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <p className="text-xs text-slate-500 mb-1">Pending Payments</p>
              <p className="font-display text-2xl font-bold text-[#004A99] tabular-nums">
                {metrics.pendingOrders}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <p className="text-xs text-slate-500 mb-1">PaySmallSmall Receivables</p>
              <p className="font-display text-2xl font-bold text-slate-900 tabular-nums">
                {formatNaira(metrics.pssOutstanding)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <p className="text-xs text-slate-500 mb-1">Out-of-Stock SKUs</p>
              <p className="font-display text-2xl font-bold text-slate-900 tabular-nums">
                {metrics.outOfStock} / {products.length}
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-6">
            <h2 className="font-display text-lg font-bold text-slate-900 mb-4">
              Category Inventory Breakdown
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {categories.map((c) => {
                const count = products.filter((p) => p.categorySlug === c.slug).length;
                return (
                  <div key={c.slug} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-xs font-semibold text-slate-900 truncate">{c.name}</p>
                    <p className="text-lg font-bold text-slate-800 tabular-nums mt-0.5">{count}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* PRODUCTS TAB */}
      {tab === 'products' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={prodSearch}
                onChange={(e) => setProdSearch(e.target.value)}
                placeholder="Search SKU, name, category..."
                className="pl-9 pr-4 py-2 text-sm bg-white border border-slate-200 rounded-lg w-72"
              />
            </div>
            <button
              type="button"
              onClick={() =>
                setEditingProduct({
                  id: `prod_${Date.now()}`,
                  name: '',
                  slug: `product-${Date.now()}`,
                  sku: `HTC-${Date.now().toString().slice(-5)}`,
                  price: 0,
                  regularPrice: 0,
                  onSale: false,
                  category: categories[0]?.name || 'Refrigerator',
                  categorySlug: categories[0]?.slug || 'refrigerator',
                  categories: [categories[0]?.name || 'Refrigerator'],
                  shortDescription: '',
                  description: '',
                  specifications: [],
                  images: [],
                  inStock: true,
                  stockQuantity: 10,
                  featured: false,
                  bestSeller: false,
                  latestArrival: true,
                })
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#004A99] text-white text-xs font-semibold rounded-lg"
            >
              <Plus className="w-4 h-4" />
              <span>Add Product</span>
            </button>
          </div>

          {editingProduct && (
            <form
              onSubmit={handleSaveProduct}
              className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm"
            >
              <div className="px-5 sm:px-7 py-5 border-b border-slate-100 bg-slate-50">
                <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#004A99]">
                  Inventory management
                </p>
                <h3 className="font-display text-xl font-bold text-slate-900 mt-1">
                  {editingProduct.name ? 'Edit product' : 'Add a new product'}
                </h3>
                <p className="text-sm text-slate-500 mt-1">
                  Enter the product details customers will see in the showroom.
                </p>
              </div>

              <div className="p-5 sm:p-7 space-y-7">
                <section className="space-y-4">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">Basic information</h4>
                    <p className="text-xs text-slate-500 mt-1">Name, product code and category.</p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="sm:col-span-2">
                      <label htmlFor="product-name" className="block text-sm font-semibold text-slate-700 mb-1.5">Product name <span className="text-rose-600">*</span></label>
                      <input id="product-name" type="text" required value={editingProduct.name}
                        onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })}
                        placeholder="e.g. Haier Thermocool 250L Inverter Refrigerator"
                        className="w-full px-4 py-3 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-100 focus:border-[#004A99]" />
                    </div>
                    <div>
                      <label htmlFor="product-sku" className="block text-sm font-semibold text-slate-700 mb-1.5">SKU / Product code <span className="text-rose-600">*</span></label>
                      <input id="product-sku" type="text" required value={editingProduct.sku}
                        onChange={(e) => setEditingProduct({ ...editingProduct, sku: e.target.value })}
                        placeholder="e.g. HTC-250INV"
                        className="w-full px-4 py-3 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-100 focus:border-[#004A99]" />
                    </div>
                    <div>
                      <label htmlFor="product-category" className="block text-sm font-semibold text-slate-700 mb-1.5">Product category <span className="text-rose-600">*</span></label>
                      <select id="product-category" required value={editingProduct.category}
                        onChange={(e) => {
                          const selected = categories.find((c) => c.name === e.target.value);
                          setEditingProduct({
                            ...editingProduct,
                            category: e.target.value,
                            categorySlug: selected?.slug || e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
                            categories: [e.target.value],
                          });
                        }}
                        className="w-full px-4 py-3 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-100 focus:border-[#004A99]">
                        {categories.map((category) => <option key={category.slug} value={category.name}>{category.name}</option>)}
                        {!categories.some((c) => c.name === editingProduct.category) && <option value={editingProduct.category}>{editingProduct.category}</option>}
                      </select>
                    </div>
                  </div>
                </section>

                <section className="space-y-4">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">Pricing and inventory</h4>
                    <p className="text-xs text-slate-500 mt-1">All prices are in Nigerian Naira (₦).</p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label htmlFor="product-price" className="block text-sm font-semibold text-slate-700 mb-1.5">Selling price (₦) <span className="text-rose-600">*</span></label>
                      <input id="product-price" type="number" min="0" step="1" required value={editingProduct.price}
                        onChange={(e) => setEditingProduct({ ...editingProduct, price: Number(e.target.value) })}
                        placeholder="Enter selling price"
                        className="w-full px-4 py-3 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-100 focus:border-[#004A99]" />
                    </div>
                    <div>
                      <label htmlFor="product-regular-price" className="block text-sm font-semibold text-slate-700 mb-1.5">Previous price (₦)</label>
                      <input id="product-regular-price" type="number" min="0" step="1" value={editingProduct.regularPrice}
                        onChange={(e) => setEditingProduct({ ...editingProduct, regularPrice: Number(e.target.value), onSale: Number(e.target.value) > Number(editingProduct.price) })}
                        placeholder="Optional"
                        className="w-full px-4 py-3 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-100 focus:border-[#004A99]" />
                      <p className="text-[11px] text-slate-500 mt-1">Only enter this when showing a discount.</p>
                    </div>
                    <div>
                      <label htmlFor="product-stock" className="block text-sm font-semibold text-slate-700 mb-1.5">Quantity in stock</label>
                      <input id="product-stock" type="number" min="0" step="1" value={editingProduct.stockQuantity}
                        onChange={(e) => setEditingProduct({ ...editingProduct, stockQuantity: Number(e.target.value), inStock: Number(e.target.value) > 0 })}
                        placeholder="e.g. 10"
                        className="w-full px-4 py-3 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-100 focus:border-[#004A99]" />
                      <p className="text-[11px] text-slate-500 mt-1">Set to 0 when unavailable.</p>
                    </div>
                  </div>
                </section>

                <section className="space-y-4">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">Product images</h4>
                    <p className="text-xs text-slate-500 mt-1">Upload clear product photos. The first image is used as the main product image.</p>
                  </div>
                  <label className="flex flex-col sm:flex-row sm:items-center gap-3 p-4 border border-dashed border-slate-300 rounded-xl bg-slate-50 cursor-pointer hover:border-[#004A99]">
                    <span className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#004A99] text-white text-sm font-semibold rounded-lg">
                      <Upload className="w-4 h-4" /> Upload product images
                    </span>
                    <span className="text-xs text-slate-500">Select up to 3 photos · PNG, JPG or WebP · Maximum 5 MB each</span>
                    <input type="file" accept="image/png,image/jpeg,image/webp" multiple className="sr-only"
                      disabled={editingProduct.images.length >= 3}
                      onChange={(e) => {
                        const files = e.currentTarget.files;
                        if (files?.length) handleUploadImages(files);
                        e.currentTarget.value = '';
                      }} />
                  </label>
                  {editingProduct.images.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {editingProduct.images.map((url, index) => (
                        <div key={url + index} className="relative border border-slate-200 rounded-xl overflow-hidden bg-slate-50">
                          <img src={url} alt={`Product image ${index + 1}`} className="w-full aspect-square object-contain p-2" />
                          <div className="flex items-center justify-between gap-2 px-2 py-2 text-[11px]">
                            <span className="font-semibold text-slate-600">{index === 0 ? 'Main image' : `Image ${index + 1}`}</span>
                            <button type="button" onClick={() => setEditingProduct({ ...editingProduct, images: editingProduct.images.filter((_, imageIndex) => imageIndex !== index) })}
                              className="text-rose-600 font-semibold">Remove</button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-5 text-center border border-slate-200 rounded-xl text-sm text-slate-500">
                      No product images added yet.
                    </div>
                  )}
                </section>

                <section className="space-y-4">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">Product description</h4>
                    <p className="text-xs text-slate-500 mt-1">A short summary and any additional product details.</p>
                  </div>
                  <div>
                    <label htmlFor="product-short-description" className="block text-sm font-semibold text-slate-700 mb-1.5">Short description</label>
                    <textarea id="product-short-description" rows={2} value={editingProduct.shortDescription || ''}
                      onChange={(e) => setEditingProduct({ ...editingProduct, shortDescription: e.target.value })}
                      placeholder="A brief summary shown with the product."
                      className="w-full px-4 py-3 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-100 focus:border-[#004A99]" />
                  </div>
                  <div>
                    <label htmlFor="product-description" className="block text-sm font-semibold text-slate-700 mb-1.5">Full description</label>
                    <textarea id="product-description" rows={5} value={editingProduct.description}
                      onChange={(e) => setEditingProduct({ ...editingProduct, description: e.target.value })}
                      placeholder="Describe the appliance, its features, capacity, model and warranty information."
                      className="w-full px-4 py-3 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-100 focus:border-[#004A99]" />
                  </div>
                </section>

                <section className="space-y-3">
                  <h4 className="text-sm font-bold text-slate-900">Storefront visibility</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {([
                      { key: 'inStock', label: 'Available for purchase', help: 'Customers can order this product.' },
                      { key: 'featured', label: 'Featured product', help: 'Show in the featured section.' },
                      { key: 'bestSeller', label: 'Best seller', help: 'Mark as a popular product.' },
                    ] as const).map(({ key, label, help }) => (
                      <label key={key} className="flex items-start gap-3 p-3 border border-slate-200 rounded-xl cursor-pointer">
                        <input type="checkbox" checked={Boolean(editingProduct[key])}
                          onChange={(e) => setEditingProduct({ ...editingProduct, [key]: e.target.checked })}
                          className="mt-0.5 h-4 w-4 accent-[#004A99]" />
                        <span><span className="block text-sm font-semibold text-slate-800">{label}</span><span className="block text-xs text-slate-500 mt-0.5">{help}</span></span>
                      </label>
                    ))}
                  </div>
                </section>

                <div className="flex flex-col-reverse sm:flex-row gap-3 pt-5 border-t border-slate-100">
                  <button type="button" onClick={() => setEditingProduct(null)}
                    className="px-5 py-3 border border-slate-200 text-sm font-semibold text-slate-700 rounded-xl hover:bg-slate-50">
                    Cancel
                  </button>
                  <button type="submit"
                    className="px-6 py-3 bg-[#004A99] text-white text-sm font-semibold rounded-xl hover:bg-[#003875]">
                    Save product
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto max-h-[520px]">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Product</th>
                    <th className="py-3 px-4 font-semibold">Category</th>
                    <th className="py-3 px-4 font-semibold">Price</th>
                    <th className="py-3 px-4 font-semibold">Stock</th>
                    <th className="py-3 px-4 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredProducts.slice(0, 60).map((p) => (
                    <tr key={p.id}>
                      <td className="py-3 px-4 font-semibold text-slate-900 max-w-xs truncate">
                        {p.name}
                      </td>
                      <td className="py-3 px-4 text-slate-600">{p.category}</td>
                      <td className="py-3 px-4 font-bold tabular-nums">{formatNaira(p.price)}</td>
                      <td className="py-3 px-4 tabular-nums">
                        {p.inStock ? `${p.stockQuantity} in stock` : 'Out of stock'}
                      </td>
                      <td className="py-3 px-4 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingProduct(p)}
                          className="text-[#004A99] font-semibold hover:underline"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteDoc(doc(db, 'products', p.id));
                            await reloadCatalog();
                            showToast('Removed from Firestore');
                          }}
                          className="text-slate-400 hover:text-rose-700"
                          aria-label="Delete product"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

        </div>
      )}

      {/* ORDERS TAB */}
      {tab === 'orders' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            {['all', 'pending', 'awaiting_verification', 'partial', 'paid'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setOrderFilter(st)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize ${
                  orderFilter === st
                    ? 'bg-slate-900 text-white'
                    : 'bg-white border border-slate-200 text-slate-600'
                }`}
              >
                {st.replace('_', ' ')}
              </button>
            ))}
          </div>

          {filteredOrders.map((ord) => (
            <div key={ord.id} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-display font-bold text-slate-900">
                    #{ord.orderNumber} · {ord.customerName} ({ord.customerPhone})
                  </p>
                  <p className="text-xs text-slate-500">
                    {ord.deliveryAddress}, {ord.city}, {ord.state} · Ref: {ord.paymentReference || 'N/A'}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-bold text-slate-900 tabular-nums">{formatNaira(ord.total)}</p>
                  <p className="text-xs text-slate-500 capitalize">
                    {ord.paymentMethod.replace('_', ' ')} · {ord.paymentStatus.replace('_', ' ')}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                {ord.paymentStatus !== 'paid' && ord.paymentMethod !== 'paysmallsmall' && (
                  <button
                    type="button"
                    onClick={() =>
                      handleUpdateOrder(ord, {
                        paymentStatus: 'paid',
                        orderStatus: 'confirmed',
                        deliveryReleaseBlocked: false,
                      })
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-700 text-white text-xs font-semibold rounded-lg"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Verify Payment & Unlock Release
                  </button>
                )}
                {(['confirmed', 'processing', 'dispatched', 'delivered'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    disabled={ord.deliveryReleaseBlocked && (st === 'dispatched' || st === 'delivered')}
                    onClick={() => handleUpdateOrder(ord, { orderStatus: st })}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg capitalize border ${
                      ord.orderStatus === st
                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                        : 'bg-white text-slate-700 border-slate-200 disabled:opacity-40'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* PAYMENTS & CREDABLY TAB */}
      {tab === 'payments' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4 font-semibold">Reference</th>
                  <th className="py-3 px-4 font-semibold">Customer</th>
                  <th className="py-3 px-4 font-semibold">Gateway</th>
                  <th className="py-3 px-4 font-semibold">Amount</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                  <th className="py-3 px-4 font-semibold">Server Verified</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-3 px-4 font-mono">{tx.reference}</td>
                    <td className="py-3 px-4">{tx.customerEmail}</td>
                    <td className="py-3 px-4 capitalize font-semibold">
                      {tx.gateway.replace('_', ' ')}
                    </td>
                    <td className="py-3 px-4 font-bold tabular-nums">{formatNaira(tx.amount)}</td>
                    <td className="py-3 px-4 capitalize">{tx.status}</td>
                    <td className="py-3 px-4">{tx.verifiedByServer ? 'Yes' : 'Pending'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* PAYSMALLSMALL ADMIN TAB */}
      {tab === 'paysmallsmall' && (
        <div className="space-y-4">
          {plans.map((pl) => (
            <div key={pl.id} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-display font-bold text-slate-900">
                    Order #{pl.orderNumber} · {pl.customerName}
                  </p>
                  <p className="text-xs text-slate-500">
                    {pl.customerEmail} · Schedule: {pl.schedule} · Paid: {formatNaira(pl.amountPaid)} /{' '}
                    {formatNaira(pl.totalAmount)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-slate-500">Outstanding Balance</p>
                  <p className="text-lg font-bold text-[#004A99] tabular-nums">
                    {formatNaira(pl.outstandingBalance)}
                  </p>
                </div>
              </div>
              {pl.outstandingBalance > 0 && (
                <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() =>
                      handleApprovePaySmallSmallPayment(
                        pl,
                        pl.amountPaid === 0 ? pl.initialDeposit : pl.instalmentAmount
                      )
                    }
                    className="px-3.5 py-2 bg-[#0F172A] text-white text-xs font-semibold rounded-lg"
                  >
                    Record Verified Instalment (
                    {formatNaira(
                      pl.amountPaid === 0 ? pl.initialDeposit : pl.instalmentAmount
                    )}
                    )
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApprovePaySmallSmallPayment(pl, pl.outstandingBalance)}
                    className="px-3.5 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-lg"
                  >
                    Mark 100% Paid & Unlock Release
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* CUSTOMERS TAB */}
      {tab === 'customers' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-3 px-4 font-semibold">Name</th>
                <th className="py-3 px-4 font-semibold">Email</th>
                <th className="py-3 px-4 font-semibold">Phone</th>
                <th className="py-3 px-4 font-semibold">Role</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {customers.map((c) => (
                <tr key={c.uid}>
                  <td className="py-3 px-4 font-semibold text-slate-900">{c.name}</td>
                  <td className="py-3 px-4">{c.email}</td>
                  <td className="py-3 px-4">{c.phone || '—'}</td>
                  <td className="py-3 px-4 capitalize">{c.role}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* SETTINGS & BANNERS TAB */}
      {tab === 'settings' && (
        <form
          onSubmit={handleSaveSettings}
          className="bg-white border border-slate-200 rounded-2xl p-6 space-y-6 max-w-3xl"
        >
          <h2 className="font-display text-lg font-bold text-slate-900">
            Showroom Settings, WhatsApp, Delivery Charges & Banners
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                WhatsApp Number (international format)
              </label>
              <input
                type="text"
                value={settingsForm.whatsappNumber}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, whatsappNumber: e.target.value })
                }
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Support Email
              </label>
              <input
                type="email"
                value={settingsForm.supportEmail}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, supportEmail: e.target.value })
                }
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Showroom Physical Address
            </label>
            <input
              type="text"
              value={settingsForm.showroomAddress}
              onChange={(e) =>
                setSettingsForm({ ...settingsForm, showroomAddress: e.target.value })
              }
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>

          <div>
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-2">
              Delivery Zones & Fees (NGN)
            </h3>
            <div className="space-y-2">
              {settingsForm.deliveryZones.map((zone, idx) => (
                <div key={zone.id} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={zone.label}
                    onChange={(e) => {
                      const next = [...settingsForm.deliveryZones];
                      next[idx] = { ...zone, label: e.target.value };
                      setSettingsForm({ ...settingsForm, deliveryZones: next });
                    }}
                    className="sm:col-span-2 px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                  <input
                    type="number"
                    value={zone.fee}
                    onChange={(e) => {
                      const next = [...settingsForm.deliveryZones];
                      next[idx] = { ...zone, fee: Number(e.target.value) };
                      setSettingsForm({ ...settingsForm, deliveryZones: next });
                    }}
                    className="px-3 py-2 text-xs border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
              ))}
            </div>
          </div>

          <div>
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-2">
              Corporate Bank Transfer Account
            </h3>
            {settingsForm.bankAccounts.map((acct, idx) => (
              <div key={idx} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  placeholder="Bank Name"
                  value={acct.bankName}
                  onChange={(e) => {
                    const next = [...settingsForm.bankAccounts];
                    next[idx] = { ...acct, bankName: e.target.value };
                    setSettingsForm({ ...settingsForm, bankAccounts: next });
                  }}
                  className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
                <input
                  type="text"
                  placeholder="Account Name"
                  value={acct.accountName}
                  onChange={(e) => {
                    const next = [...settingsForm.bankAccounts];
                    next[idx] = { ...acct, accountName: e.target.value };
                    setSettingsForm({ ...settingsForm, bankAccounts: next });
                  }}
                  className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
                <input
                  type="text"
                  placeholder="Account Number"
                  value={acct.accountNumber}
                  onChange={(e) => {
                    const next = [...settingsForm.bankAccounts];
                    next[idx] = { ...acct, accountNumber: e.target.value };
                    setSettingsForm({ ...settingsForm, bankAccounts: next });
                  }}
                  className="px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono"
                />
              </div>
            ))}
          </div>

          <button
            type="submit"
            className="px-6 py-3 bg-[#004A99] text-white text-sm font-semibold rounded-xl hover:bg-[#003875]"
          >
            Save Store Settings
          </button>
        </form>
      )}
    </main>
  );
}
