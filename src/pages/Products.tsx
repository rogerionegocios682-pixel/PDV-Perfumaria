import React, { useState, useMemo } from 'react';
import {
  Package,
  Plus,
  Search,
  Filter,
  Edit2,
  Trash2,
  CheckCircle,
  AlertTriangle,
  XCircle,
  Sparkles,
  ExternalLink,
  ChevronDown,
  X,
  ImagePlus,
  RefreshCw,
} from 'lucide-react';
import { db } from '../services/db';
import { normalizeBeverage } from '../services/beverage';
import {
  PRODUCT_IMAGE_ACCEPT,
  PRODUCT_IMAGES_TOTAL_MAX_CHARS,
  isProductImageDataUrl,
  processProductImageFile,
  productImagesTotalChars,
} from '../services/productImage';
import { Product, ProductCategory, ProductType, Supplier } from '../types';

const CATEGORIES: ProductCategory[] = [
  'Perfumes',
  'Body Splash',
  'Hidratantes',
  'Desodorantes',
  'Kits',
  'Maquiagem',
  'Cosméticos',
  'Cabelos',
  'Acessórios',
  'Calçados',
  'Bebidas',
  'Outros',
];

const PRODUCT_TYPES: ProductType[] = [
  'Eau de Parfum (EDP)',
  'Eau de Toilette (EDT)',
  'Eau de Cologne (EDC)',
  'Parfum / Extrait',
  'Splash',
  'Creme / Loção',
  'Spray',
  'Tênis',
  'Sandália',
  'Sapato Social',
  'Bota',
  'Chinelo',
  'Cerveja','Refrigerante','Água','Suco','Destilado','Energético',
  'Outro',
];

export const Products: React.FC = () => {
  const [products, setProducts] = useState<Product[]>(() => db.getProducts());
  const suppliers = useMemo(() => db.getSuppliers(), []);

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [stockFilter, setStockFilter] = useState<'ALL' | 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'ACTIVE' | 'INACTIVE'>('ALL');

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  // Form State
  const [formData, setFormData] = useState<Partial<Product>>({
    code: '',
    barcode: '',
    name: '',
    brand: '',
    category: 'Perfumes',
    productType: 'Eau de Parfum (EDP)',
    volumeMl: '100ml',
    fragrance: '',
    supplierId: suppliers[0]?.id || '',
    costPrice: 0,
    salePrice: 0,
    currentStock: 0,
    minStock: 5,
    unit: 'UN',
    active: true,
    imageUrl: '',
    notes: '',
  });

  const [formError, setFormError] = useState('');
  const [imageBusy, setImageBusy] = useState(false);
  const [imageError, setImageError] = useState('');
  const [sizesText, setSizesText] = useState('');

  const refreshList = () => {
    setProducts(db.getProducts());
  };

  // Filtered list
  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      // Search
      const term = searchTerm.trim().toLowerCase();
      const sup = suppliers.find((s) => s.id === p.supplierId);
      const matchesSearch =
        !term ||
        p.name.toLowerCase().includes(term) ||
        p.code.toLowerCase().includes(term) ||
        p.barcode.includes(term) ||
        p.brand.toLowerCase().includes(term) ||
        p.fragrance.toLowerCase().includes(term) ||
        (sup && (sup.name.toLowerCase().includes(term) || sup.tradeName.toLowerCase().includes(term)));

      // Category
      const matchesCategory = selectedCategory === 'ALL' || p.category === selectedCategory;

      // Stock / Status
      let matchesStock = true;
      if (stockFilter === 'IN_STOCK') matchesStock = p.currentStock > p.minStock && p.active;
      else if (stockFilter === 'LOW_STOCK') matchesStock = p.currentStock > 0 && p.currentStock <= p.minStock && p.active;
      else if (stockFilter === 'OUT_OF_STOCK') matchesStock = p.currentStock === 0 && p.active;
      else if (stockFilter === 'ACTIVE') matchesStock = p.active;
      else if (stockFilter === 'INACTIVE') matchesStock = !p.active;

      return matchesSearch && matchesCategory && matchesStock;
    });
  }, [products, searchTerm, selectedCategory, stockFilter, suppliers]);

  // Open Create Modal
  const handleOpenCreate = () => {
    const nextNum = products.length + 1;
    const generatedCode = `PERF-${String(nextNum).padStart(3, '0')}`;
    const generatedBarcode = `789100100${String(nextNum).padStart(4, '0')}`;

    setEditingProduct(null);
    setFormData({
      code: generatedCode,
      barcode: generatedBarcode,
      name: '',
      brand: '',
      category: 'Perfumes',
      productType: 'Eau de Parfum (EDP)',
      volumeMl: '100ml',
      fragrance: '',
      supplierId: suppliers[0]?.id || '',
      costPrice: 0,
      salePrice: 0,
      currentStock: 0,
      minStock: 5,
      unit: 'UN',
      active: true,
      imageUrl: '',
      notes: '',
    });
    setSizesText('');
    setFormError('');
    setImageError('');
    setIsModalOpen(true);
  };

  // Open Edit Modal
  const handleOpenEdit = (product: Product) => {
    setEditingProduct(product);
    setFormData({ ...product });
    setSizesText(product.stockBySize ? Object.entries(product.stockBySize).map(([sz, q]) => `${sz}:${q}`).join(', ') : '');
    setFormError('');
    setImageError('');
    setIsModalOpen(true);
  };


  // Upload da foto do produto: otimiza no navegador e guarda no imageUrl.
  const handleProductImage = async (file: File | undefined) => {
    if (!file) return;
    setImageError('');
    setImageBusy(true);
    try {
      const dataUrl = await processProductImageFile(file);
      const others = products.filter((p) => p.id !== editingProduct?.id);
      if (productImagesTotalChars(others) + dataUrl.length > PRODUCT_IMAGES_TOTAL_MAX_CHARS) {
        setImageError('As fotos dos produtos atingiram o limite de armazenamento da loja. Remova fotos de produtos antigos ou use um link de imagem.');
        return;
      }
      setFormData((prev) => ({ ...prev, imageUrl: dataUrl }));
    } catch (err) {
      setImageError(err instanceof Error ? err.message : 'Não foi possível enviar a foto.');
    } finally {
      setImageBusy(false);
    }
  };

  // Save Product
  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name?.trim()) {
      setFormError('O nome do produto é obrigatório.');
      return;
    }
    if (!formData.code?.trim()) {
      setFormError('O código interno é obrigatório.');
      return;
    }
    if ((formData.salePrice || 0) <= 0) {
      setFormError('O preço de venda deve ser maior que zero.');
      return;
    }

    const isShoe = formData.category === 'Calçados';
    const stockBySize: Record<string, number> = {};
    if (isShoe) {
      for (const part of sizesText.split(',')) {
        const [sz, q] = part.split(':').map((x) => x?.trim());
        if (sz) stockBySize[sz] = Math.max(0, Number(q) || 0);
      }
      if (!Object.keys(stockBySize).length) {
        setFormError('Para calçado, informe as numerações com estoque. Ex.: 36:2, 37:3, 38:4');
        return;
      }
    }
    const id = editingProduct ? editingProduct.id : 'prod_' + Date.now();
    const productToSave: Product = {
      id,
      code: formData.code!.trim(),
      barcode: formData.barcode?.trim() || `789${Date.now().toString().slice(-10)}`,
      name: formData.name!.trim(),
      brand: formData.brand?.trim() || 'Importado',
      category: formData.category as ProductCategory,
      productType: formData.productType as ProductType,
      volumeMl: isShoe ? '' : formData.volumeMl?.trim() || '100ml',
      fragrance: isShoe ? '' : formData.fragrance?.trim() || 'Aromático',
      supplierId: formData.supplierId || suppliers[0]?.id || '',
      costPrice: Number(formData.costPrice) || 0,
      salePrice: Number(formData.salePrice) || 0,
      currentStock: isShoe ? Object.values(stockBySize).reduce((a, b) => a + b, 0) : Number(formData.currentStock) || 0,
      minStock: Number(formData.minStock) || 5,
      unit: isShoe ? 'PAR' : formData.unit || 'UN',
      createdAt: editingProduct ? editingProduct.createdAt : new Date().toISOString(),
      active: formData.active !== false,
      imageUrl: formData.imageUrl?.trim() || '',
      notes: formData.notes?.trim() || '',
      model: isShoe ? formData.model?.trim() || '' : undefined,
      color: isShoe ? formData.color?.trim() || '' : undefined,
      sizes: isShoe ? Object.keys(stockBySize) : undefined,
      stockBySize: isShoe ? stockBySize : undefined,
      beverage: normalizeBeverage(formData.beverage, Number(formData.currentStock) || 0),
      fiscal: formData.fiscal ? {
        ncm: String(formData.fiscal.ncm || '').replace(/\D/g, '').slice(0, 8),
        cest: String(formData.fiscal.cest || '').replace(/\D/g, '').slice(0, 7) || undefined,
        cfop: String(formData.fiscal.cfop || '').replace(/\D/g, '').slice(0, 4),
        csosn: formData.fiscal.csosn || undefined,
        cstIcms: formData.fiscal.cstIcms || undefined,
        origem: Number(formData.fiscal.origem ?? 0),
        unidadeComercial: String(formData.fiscal.unidadeComercial || formData.unit || 'UN').toUpperCase().slice(0, 6),
        aliquotaIcms: Number(formData.fiscal.aliquotaIcms) || 0,
        cstPis: formData.fiscal.cstPis || undefined,
        aliquotaPis: Number(formData.fiscal.aliquotaPis) || 0,
        cstCofins: formData.fiscal.cstCofins || undefined,
        aliquotaCofins: Number(formData.fiscal.aliquotaCofins) || 0,
        informacoesAdicionais: formData.fiscal.informacoesAdicionais?.trim() || undefined,
      } : undefined,
    };

    db.saveProduct(productToSave);
    refreshList();
    setIsModalOpen(false);
  };

  const handleToggleActive = (product: Product) => {
    const updated = { ...product, active: !product.active };
    db.saveProduct(updated);
    refreshList();
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-stone-200/80 shadow-xs">
        <div>
          <div className="flex items-center space-x-2 text-amber-700 text-xs font-semibold uppercase tracking-wider mb-1">
            <Package className="w-3.5 h-3.5 text-amber-600" />
            <span>Gerenciamento de Catálogo</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-stone-900">
            Produtos da loja
          </h1>
          <p className="text-xs sm:text-sm text-stone-500 mt-0.5">
            Cadastre perfumes e calçados com preço, numeração e estoque.
          </p>
        </div>

        <button
          onClick={handleOpenCreate} disabled={!db.hasCurrentPermission('stock.create')}
          className="flex items-center space-x-2 px-4 py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs sm:text-sm rounded-xl shadow-xs transition-colors self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Cadastrar Perfume / Produto</span>
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white p-4 rounded-2xl border border-stone-200/80 shadow-xs space-y-3">
        <div className="flex flex-col md:flex-row items-center gap-3">
          {/* Search Input */}
          <div className="relative flex-1 w-full">
            <Search className="w-4 h-4 absolute left-3.5 top-3 text-stone-400" />
            <input
              type="text"
              placeholder="Buscar por nome, código, barras, marca ou notas olfativas..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-stone-50/60 border border-stone-200/80 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-amber-500 focus:bg-white transition-colors"
            />
          </div>

          {/* Category Dropdown */}
          <div className="w-full md:w-52">
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="w-full py-2 px-3 bg-stone-50/60 border border-stone-200/80 rounded-xl text-xs sm:text-sm text-stone-700 focus:outline-none focus:ring-1 focus:ring-amber-500 focus:bg-white transition-colors"
            >
              <option value="ALL">Todas as Categorias</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Status & Stock Pills */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-stone-100 text-xs">
          <span className="text-stone-400 font-medium mr-1 flex items-center space-x-1">
            <Filter className="w-3 h-3" />
            <span>Filtros:</span>
          </span>
          {[
            { id: 'ALL', label: `Todos (${products.length})` },
            {
              id: 'IN_STOCK',
              label: `Em Estoque (${products.filter((p) => p.active && p.currentStock > p.minStock).length})`,
            },
            {
              id: 'LOW_STOCK',
              label: `Estoque Baixo (${products.filter((p) => p.active && p.currentStock > 0 && p.currentStock <= p.minStock).length})`,
              color: 'text-amber-700 bg-amber-50 border-amber-200',
            },
            {
              id: 'OUT_OF_STOCK',
              label: `Sem Estoque (${products.filter((p) => p.active && p.currentStock === 0).length})`,
              color: 'text-rose-700 bg-rose-50 border-rose-200',
            },
            { id: 'ACTIVE', label: 'Ativos' },
            { id: 'INACTIVE', label: 'Inativos' },
          ].map((pill) => (
            <button
              key={pill.id}
              onClick={() => setStockFilter(pill.id as any)}
              className={`px-3 py-1 rounded-lg border text-xs font-medium transition-colors ${
                stockFilter === pill.id
                  ? 'bg-stone-900 text-white border-stone-900 shadow-xs'
                  : pill.color || 'bg-stone-50 hover:bg-stone-100 text-stone-600 border-stone-200/80'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {/* Products Table */}
      <div className="bg-white rounded-2xl border border-stone-200/80 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-stone-50/60 border-b border-stone-200/80 text-stone-500 font-semibold text-[11px] uppercase tracking-wider">
                <th className="py-3 px-4">Produto &amp; Fragrância</th>
                <th className="py-3 px-3">Código / Barras</th>
                <th className="py-3 px-3">Categoria &amp; Tipo</th>
                <th className="py-3 px-3 text-right">Custo / Venda</th>
                <th className="py-3 px-3 text-center">Estoque</th>
                <th className="py-3 px-3 text-center">Status</th>
                <th className="py-3 px-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-stone-400">
                    <Package className="w-10 h-10 mx-auto mb-2 text-stone-300 stroke-[1.5]" />
                    <p className="text-sm font-medium text-stone-600">Nenhum produto encontrado</p>
                    <p className="text-xs text-stone-400">Tente ajustar seus filtros de busca acima.</p>
                  </td>
                </tr>
              ) : (
                filteredProducts.map((p) => {
                  const supplier = suppliers.find((s) => s.id === p.supplierId);
                  const isLow = p.currentStock > 0 && p.currentStock <= p.minStock;
                  const isZero = p.currentStock === 0;

                  return (
                    <tr key={p.id} className="hover:bg-stone-50/50 transition-colors">
                      {/* Product Name & Visual */}
                      <td className="py-3 px-4">
                        <div className="flex items-center space-x-3">
                          <div className="w-10 h-10 rounded-xl bg-stone-50 overflow-hidden border border-stone-150 flex-shrink-0 flex items-center justify-center">
                            {p.imageUrl ? (
                              <img src={p.imageUrl} alt={p.name} className="w-full h-full object-cover" />
                            ) : (
                              <Sparkles className="w-4 h-4 text-stone-300" />
                            )}
                          </div>
                          <div>
                            <div className="font-semibold text-stone-900 text-xs sm:text-sm leading-tight flex items-center space-x-1.5">
                              <span>{p.name}</span>
                              <span className="font-mono text-[10px] text-stone-600 bg-stone-100 px-1.5 py-0.5 rounded">
                                {p.category === 'Calçados' ? [p.model, p.color].filter(Boolean).join(' · ') : p.volumeMl}
                              </span>
                            </div>
                            <div className="text-[11px] text-amber-700 font-semibold">{p.brand}</div>
                            <div className="text-[11px] text-stone-500 italic truncate max-w-xs">{p.fragrance}</div>
                          </div>
                        </div>
                      </td>

                      {/* Code / Barcode */}
                      <td className="py-3 px-3 font-mono text-xs">
                        <div className="font-semibold text-stone-800">{p.code}</div>
                        <div className="text-[11px] text-stone-400">{p.barcode}</div>
                      </td>

                      {/* Category & Type */}
                      <td className="py-3 px-3">
                        <span className="inline-block px-2 py-0.5 rounded-md bg-stone-100 text-stone-700 font-medium text-[11px] mb-0.5">
                          {p.category}
                        </span>
                        <div className="text-[11px] text-stone-400">{p.productType}</div>
                      </td>

                      {/* Cost / Sale Price */}
                      <td className="py-3 px-3 text-right">
                        <div className="font-semibold text-stone-900 font-mono text-xs sm:text-sm">R$ {p.salePrice.toFixed(2)}</div>
                        <div className="text-[11px] text-stone-400 font-mono">Custo: R$ {p.costPrice.toFixed(2)}</div>
                      </td>

                      {/* Stock Level */}
                      <td className="py-3 px-3 text-center">
                        <span
                          className={`inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                            isZero
                              ? 'bg-rose-50 text-rose-700 border border-rose-200'
                              : isLow
                              ? 'bg-amber-50 text-amber-700 border border-amber-200'
                              : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          }`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${isZero ? 'bg-rose-500' : isLow ? 'bg-amber-500' : 'bg-emerald-500'}`} />
                          <span>
                            {p.currentStock} {p.unit}
                          </span>
                        </span>
                        <div className="text-[10px] text-stone-400 mt-0.5">Mín: {p.minStock}</div>
                      </td>

                      {/* Status */}
                      <td className="py-3 px-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                            p.active ? 'bg-stone-100 text-stone-700' : 'bg-rose-50 text-rose-600'
                          }`}
                        >
                          {p.active ? 'Ativo' : 'Inativo'}
                        </span>
                      </td>

                      {/* Actions */}
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end space-x-1">
                          <button
                            onClick={() => handleOpenEdit(p)} disabled={!db.hasCurrentPermission('stock.edit')}
                            title="Editar produto"
                            className="p-1.5 text-stone-400 hover:text-stone-700 hover:bg-stone-100 rounded-lg transition-colors"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleToggleActive(p)}
                            title={p.active ? 'Inativar produto' : 'Ativar produto'}
                            className={`p-1.5 rounded-lg transition-colors ${
                              p.active ? 'text-stone-400 hover:text-rose-600 hover:bg-rose-50' : 'text-emerald-600 hover:bg-emerald-50'
                            }`}
                          >
                            {p.active ? <XCircle className="w-4 h-4" /> : <CheckCircle className="w-4 h-4" />}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/60 backdrop-blur-xs animate-fade-in">
          <div className="bg-white rounded-2xl shadow-xl max-w-2xl w-full overflow-hidden border border-stone-200 flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-stone-100 flex items-center justify-between">
              <div>
                <h3 className="font-serif font-bold text-lg text-stone-900">
                  {editingProduct ? 'Editar Perfume / Produto' : 'Novo Cadastro de Produto'}
                </h3>
                <p className="text-xs text-stone-500">Preencha os dados e parâmetros da fragrância</p>
              </div>
              <button onClick={() => setIsModalOpen(false)} className="w-8 h-8 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100 flex items-center justify-center transition-colors">
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Form Body */}
            <form onSubmit={handleSave} className="p-6 overflow-y-auto space-y-4 text-xs">
              {formError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 flex items-center space-x-2 font-medium">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Basic Details */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-stone-700 mb-1">Nome do Produto / Perfume *</label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: Bleu Intense Eau de Parfum"
                    value={formData.name || ''}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="w-full px-3 py-2 border border-stone-200/80 rounded-xl focus:outline-none focus:ring-1 focus:ring-amber-500 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-medium text-stone-700 mb-1">Marca / Fabricante *</label>
                  <input
                    type="text"
                    placeholder="Ex: Chantal Prestige, Maison Noir"
                    value={formData.brand || ''}
                    onChange={(e) => setFormData({ ...formData, brand: e.target.value })}
                    className="w-full px-3 py-2 border border-stone-200/80 rounded-xl focus:outline-none focus:ring-1 focus:ring-amber-500 text-xs"
                  />
                </div>
              </div>

              {/* Codes */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-stone-700 mb-1">Código Interno (SKU) *</label>
                  <input
                    type="text"
                    required
                    placeholder="PERF-001"
                    value={formData.code || ''}
                    onChange={(e) => setFormData({ ...formData, code: e.target.value })}
                    className="w-full px-3 py-2 font-mono border border-stone-200/80 rounded-xl focus:outline-none focus:ring-1 focus:ring-amber-500 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-medium text-stone-700 mb-1">Código de Barras (EAN) *</label>
                  <input
                    type="text"
                    placeholder="7891001002011"
                    value={formData.barcode || ''}
                    onChange={(e) => setFormData({ ...formData, barcode: e.target.value })}
                    className="w-full px-3 py-2 font-mono border border-stone-200/80 rounded-xl focus:outline-none focus:ring-1 focus:ring-amber-500 text-xs"
                  />
                </div>
              </div>

              {/* Category, Type, Volume */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-stone-700 mb-1">Categoria</label>
                  <select
                    value={formData.category}
                    onChange={(e) => setFormData({ ...formData, category: e.target.value as ProductCategory })}
                    className="w-full px-3 py-2 border border-stone-200/80 rounded-xl focus:outline-none focus:ring-1 focus:ring-amber-500 text-xs"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-stone-700 mb-1">Tipo de Produto</label>
                  <select
                    value={formData.productType}
                    onChange={(e) => setFormData({ ...formData, productType: e.target.value as ProductType })}
                    className="w-full px-3 py-2 border border-stone-200/80 rounded-xl focus:outline-none focus:ring-1 focus:ring-amber-500 text-xs"
                  >
                    {PRODUCT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-stone-700 mb-1">Volume / Conteúdo</label>
                  <input
                    type="text"
                    placeholder="Ex: 100ml, 50ml, 200g"
                    value={formData.volumeMl || ''}
                    onChange={(e) => setFormData({ ...formData, volumeMl: e.target.value })}
                    className="w-full px-3 py-2 border border-stone-200/80 rounded-xl focus:outline-none focus:ring-1 focus:ring-amber-500 text-xs"
                  />
                </div>
              </div>

              {/* Fragrance / Olfactory Family */}
              <div>
                <label className="block font-medium text-stone-700 mb-1">Notas Olfativas / Fragrância</label>
                <input
                  type="text"
                  placeholder="Ex: Amadeirado Especiado com notas de Cedro, Pimenta e Bergamota"
                  value={formData.fragrance || ''}
                  onChange={(e) => setFormData({ ...formData, fragrance: e.target.value })}
                  className="w-full px-3 py-2 border border-stone-200/80 rounded-xl focus:outline-none focus:ring-1 focus:ring-amber-500 text-xs"
                />
              </div>

              {formData.category === 'Calçados' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3.5">
                  <div>
                    <label className="block font-medium text-stone-700 mb-1">Modelo</label>
                    <input type="text" placeholder="Ex.: Urban Confort" value={formData.model || ''}
                      onChange={(e) => setFormData({ ...formData, model: e.target.value })}
                      className="w-full px-3 py-2 border border-stone-200/80 rounded-xl bg-white text-xs" />
                  </div>
                  <div>
                    <label className="block font-medium text-stone-700 mb-1">Cor</label>
                    <input type="text" placeholder="Ex.: Branco" value={formData.color || ''}
                      onChange={(e) => setFormData({ ...formData, color: e.target.value })}
                      className="w-full px-3 py-2 border border-stone-200/80 rounded-xl bg-white text-xs" />
                  </div>
                  <div>
                    <label className="block font-medium text-stone-700 mb-1">Numeração e estoque *</label>
                    <input type="text" placeholder="36:2, 37:3, 38:4" value={sizesText}
                      onChange={(e) => setSizesText(e.target.value)}
                      className="w-full px-3 py-2 border border-stone-200/80 rounded-xl bg-white text-xs font-mono" />
                    <p className="mt-1 text-[11px] text-stone-500">Formato tamanho:quantidade, separado por vírgula.</p>
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 space-y-3">
                <label className="flex items-center gap-2 font-bold text-sm"><input type="checkbox" checked={!!formData.beverage?.enabled} onChange={(e)=>setFormData({...formData, category: e.target.checked ? 'Bebidas' : formData.category, beverage:{enabled:e.target.checked,unitsPerCase:formData.beverage?.unitsPerCase||12,casePrice:formData.beverage?.casePrice,coldUnitPrice:formData.beverage?.coldUnitPrice,coldCasePrice:formData.beverage?.coldCasePrice,returnable:!!formData.beverage?.returnable,depositValue:formData.beverage?.depositValue||0,coldStockUnits:formData.beverage?.coldStockUnits||0,emptyBottles:formData.beverage?.emptyBottles||0}})} /> Produto de depósito de bebidas</label>
                {formData.beverage?.enabled && <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {([['unitsPerCase','Unidades por caixa/engradado'],['casePrice','Preço caixa natural R$'],['coldUnitPrice','Preço unidade gelada R$'],['coldCasePrice','Preço caixa gelada R$'],['depositValue','Caução vasilhame R$'],['coldStockUnits','Estoque gelado (un)'],['emptyBottles','Vazios em estoque']] as const).map(([k,label])=>(
                    <div key={k}><label className="block font-medium mb-1">{label}</label><input type="number" min="0" step="0.01" value={(formData.beverage as any)?.[k] ?? ''} onChange={(e)=>setFormData({...formData,beverage:{...formData.beverage!,[k]:Number(e.target.value)}})} className="w-full px-2 py-1.5 border rounded-lg bg-white"/></div>))}
                  <label className="flex items-center gap-2"><input type="checkbox" checked={!!formData.beverage.returnable} onChange={(e)=>setFormData({...formData,beverage:{...formData.beverage!,returnable:e.target.checked}})} /> Vasilhame retornável</label>
                  <p className="col-span-full text-[11px] text-stone-500">Estoque atual é em unidades. Gelado é parte dele; natural = total − gelado. Preço unidade natural é o Preço Venda acima.</p>
                </div>}
              </div>

              {/* Tributário do produto — NFC-e/NF-e (validar com o contador) */}
              <div className="rounded-xl border border-stone-200 bg-stone-50/60 p-3.5 space-y-3">
                <div className="font-bold text-sm">Fiscal do produto (NFC-e/NF-e)</div>
                <p className="text-[11px] text-stone-500">Nada é preenchido automaticamente: informe conforme o contador da empresa. Sem estes dados a NFC-e é recusada antes da transmissão.</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {([['ncm','NCM (8 dígitos)'],['cest','CEST (7, se houver)'],['cfop','CFOP (ex.: 5102)'],['unidadeComercial','Unidade comercial (UN/KG/CX)']] as const).map(([k,label])=>(
                    <div key={k}><label className="block font-medium mb-1">{label}</label>
                      <input value={(formData.fiscal as any)?.[k] ?? ''} onChange={(e)=>setFormData({...formData,fiscal:{ncm:'',cfop:'',origem:0,unidadeComercial:formData.unit||'UN',...(formData.fiscal||{}),[k]:e.target.value}})}
                        className="w-full px-2 py-1.5 border rounded-lg bg-white font-mono" /></div>))}
                  <div><label className="block font-medium mb-1">CSOSN (Simples/MEI)</label>
                    <select value={formData.fiscal?.csosn || ''} onChange={(e)=>setFormData({...formData,fiscal:{ncm:'',cfop:'',origem:0,unidadeComercial:formData.unit||'UN',...(formData.fiscal||{}),csosn:e.target.value}})} className="w-full px-2 py-1.5 border rounded-lg bg-white">
                      <option value="">Selecione</option>
                      {['101','102','103','201','202','203','300','400','500','900'].map((v)=><option key={v} value={v}>{v}</option>)}
                    </select></div>
                  <div><label className="block font-medium mb-1">CST ICMS (Regime Normal)</label>
                    <select value={formData.fiscal?.cstIcms || ''} onChange={(e)=>setFormData({...formData,fiscal:{ncm:'',cfop:'',origem:0,unidadeComercial:formData.unit||'UN',...(formData.fiscal||{}),cstIcms:e.target.value}})} className="w-full px-2 py-1.5 border rounded-lg bg-white">
                      <option value="">Selecione</option>
                      {['00','10','20','30','40','41','50','51','60','70','90'].map((v)=><option key={v} value={v}>{v}</option>)}
                    </select></div>
                  <div><label className="block font-medium mb-1">Origem (0-8)</label>
                    <input type="number" min="0" max="8" value={formData.fiscal?.origem ?? 0} onChange={(e)=>setFormData({...formData,fiscal:{ncm:'',cfop:'',unidadeComercial:formData.unit||'UN',...(formData.fiscal||{}),origem:Number(e.target.value)}})} className="w-full px-2 py-1.5 border rounded-lg bg-white" /></div>
                  {([['aliquotaIcms','Alíquota ICMS %'],['aliquotaPis','Alíquota PIS %'],['aliquotaCofins','Alíquota COFINS %']] as const).map(([k,label])=>(
                    <div key={k}><label className="block font-medium mb-1">{label}</label>
                      <input type="number" min="0" max="100" step="0.01" value={(formData.fiscal as any)?.[k] ?? ''} onChange={(e)=>setFormData({...formData,fiscal:{ncm:'',cfop:'',origem:0,unidadeComercial:formData.unit||'UN',...(formData.fiscal||{}),[k]:Number(e.target.value)}})} className="w-full px-2 py-1.5 border rounded-lg bg-white" /></div>))}
                  <div><label className="block font-medium mb-1">CST PIS</label>
                    <input value={formData.fiscal?.cstPis || ''} onChange={(e)=>setFormData({...formData,fiscal:{ncm:'',cfop:'',origem:0,unidadeComercial:formData.unit||'UN',...(formData.fiscal||{}),cstPis:e.target.value}})} className="w-full px-2 py-1.5 border rounded-lg bg-white font-mono" placeholder="Ex.: 49" /></div>
                  <div><label className="block font-medium mb-1">CST COFINS</label>
                    <input value={formData.fiscal?.cstCofins || ''} onChange={(e)=>setFormData({...formData,fiscal:{ncm:'',cfop:'',origem:0,unidadeComercial:formData.unit||'UN',...(formData.fiscal||{}),cstCofins:e.target.value}})} className="w-full px-2 py-1.5 border rounded-lg bg-white font-mono" placeholder="Ex.: 49" /></div>
                </div>
              </div>

              {/* Supplier */}
              <div>
                <label className="block font-medium text-stone-700 mb-1">Fornecedor Preferencial</label>
                <select
                  value={formData.supplierId}
                  onChange={(e) => setFormData({ ...formData, supplierId: e.target.value })}
                  className="w-full px-3 py-2 border border-stone-200/80 rounded-xl focus:outline-none focus:ring-1 focus:ring-amber-500 text-xs"
                >
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.tradeName || s.name} ({s.document})
                    </option>
                  ))}
                </select>
              </div>

              {/* Pricing & Stock */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 bg-stone-50/60 rounded-xl border border-stone-200/80">
                <div>
                  <label className="block font-medium text-stone-700 mb-1">Custo Compra (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={formData.costPrice || ''}
                    onChange={(e) => setFormData({ ...formData, costPrice: Number(e.target.value) })}
                    className="w-full px-2.5 py-1.5 font-mono text-xs border border-stone-200 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label className="block font-medium text-stone-700 mb-1">Preço Venda (R$) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={formData.salePrice || ''}
                    onChange={(e) => setFormData({ ...formData, salePrice: Number(e.target.value) })}
                    className="w-full px-2.5 py-1.5 font-mono font-semibold text-amber-800 border border-stone-200 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label className="block font-medium text-stone-700 mb-1">Estoque Atual</label>
                  <input
                    type="number"
                    min="0"
                    value={formData.currentStock ?? 0}
                    onChange={(e) => setFormData({ ...formData, currentStock: Number(e.target.value) })}
                    className="w-full px-2.5 py-1.5 font-mono text-xs border border-stone-200 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label className="block font-medium text-stone-700 mb-1">Estoque Mínimo</label>
                  <input
                    type="number"
                    min="0"
                    value={formData.minStock ?? 5}
                    onChange={(e) => setFormData({ ...formData, minStock: Number(e.target.value) })}
                    className="w-full px-2.5 py-1.5 font-mono text-xs border border-stone-200 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
              </div>

              {/* Foto do produto (upload) & Unidade */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-stone-700 mb-1">Foto do produto</label>
                  <div
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => { e.preventDefault(); void handleProductImage(e.dataTransfer.files?.[0]); }}
                    className="flex items-center gap-3 p-3 border border-dashed border-stone-300 rounded-xl bg-stone-50/60"
                  >
                    <div className="w-16 h-16 shrink-0 rounded-xl bg-white border border-stone-200 overflow-hidden flex items-center justify-center">
                      {formData.imageUrl ? (
                        <img src={formData.imageUrl} alt="Foto do produto" className="w-full h-full object-cover" />
                      ) : (
                        <ImagePlus className="w-6 h-6 text-stone-300" />
                      )}
                    </div>
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap gap-1.5">
                        <label className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] bg-stone-900 hover:bg-stone-800 text-white font-semibold rounded-lg cursor-pointer ${imageBusy ? 'opacity-60 pointer-events-none' : ''}`}>
                          {formData.imageUrl ? <RefreshCw className="w-3.5 h-3.5" /> : <ImagePlus className="w-3.5 h-3.5" />}
                          <span>{imageBusy ? 'Enviando...' : formData.imageUrl ? 'Trocar foto' : 'Enviar foto'}</span>
                          <input
                            type="file"
                            accept={PRODUCT_IMAGE_ACCEPT}
                            className="hidden"
                            onChange={(e) => { void handleProductImage(e.target.files?.[0]); e.target.value = ''; }}
                          />
                        </label>
                        {formData.imageUrl && (
                          <button
                            type="button"
                            onClick={() => { setFormData({ ...formData, imageUrl: '' }); setImageError(''); }}
                            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] border border-stone-200 bg-white hover:bg-rose-50 hover:text-rose-700 text-stone-600 font-semibold rounded-lg"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remover</span>
                          </button>
                        )}
                      </div>
                      <p className="text-[11px] text-stone-500">
                        JPG, PNG ou WebP até 12 MB — a foto é otimizada automaticamente. No celular, dá para tirar a foto na hora.
                      </p>
                      {imageError && <p className="text-[11px] font-medium text-rose-700">{imageError}</p>}
                    </div>
                  </div>
                  <details className="mt-1.5">
                    <summary className="text-[11px] text-stone-400 cursor-pointer select-none">Usar link de imagem (opcional)</summary>
                    <input
                      type="url"
                      placeholder="https://..."
                      value={isProductImageDataUrl(formData.imageUrl) ? '' : formData.imageUrl || ''}
                      onChange={(e) => setFormData({ ...formData, imageUrl: e.target.value })}
                      className="mt-1.5 w-full px-3 py-2 border border-stone-200/80 rounded-xl focus:outline-none focus:ring-1 focus:ring-amber-500 text-xs"
                    />
                    {isProductImageDataUrl(formData.imageUrl) && (
                      <p className="mt-1 text-[11px] text-stone-500">Foto enviada pelo aparelho. Colar um link substitui a foto.</p>
                    )}
                  </details>
                </div>
                <div>
                  <label className="block font-medium text-stone-700 mb-1">Unidade &amp; Status</label>
                  <div className="flex space-x-2">
                    <select
                      value={formData.unit}
                      onChange={(e) => setFormData({ ...formData, unit: e.target.value })}
                      className="w-1/2 px-3 py-2 border border-stone-200/80 rounded-xl focus:outline-none focus:ring-1 focus:ring-amber-500 text-xs"
                    >
                      <option value="UN">Unidade (UN)</option>
                      <option value="KIT">Kit (KIT)</option>
                      <option value="CX">Caixa (CX)</option>
                    </select>
                    <label className="w-1/2 flex items-center space-x-2 px-3 py-2 border border-stone-200/80 rounded-xl bg-stone-50 cursor-pointer text-xs">
                      <input
                        type="checkbox"
                        checked={formData.active}
                        onChange={(e) => setFormData({ ...formData, active: e.target.checked })}
                        className="rounded text-amber-600 focus:ring-amber-500"
                      />
                      <span className="font-medium text-stone-700">Produto Ativo</span>
                    </label>
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-medium text-stone-700 mb-1">Observações Gerais</label>
                <textarea
                  rows={2}
                  placeholder="Informações adicionais, fixação, lote especial..."
                  value={formData.notes || ''}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  className="w-full px-3 py-2 border border-stone-200/80 rounded-xl focus:outline-none focus:ring-1 focus:ring-amber-500 text-xs"
                />
              </div>

              {/* Footer Actions */}
              <div className="pt-3 flex justify-end space-x-3 border-t border-stone-100">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-stone-600 hover:bg-stone-100 rounded-xl font-medium transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={imageBusy}
                  className="px-5 py-2.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-semibold rounded-xl shadow-xs transition-colors"
                >
                  Salvar Produto
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
