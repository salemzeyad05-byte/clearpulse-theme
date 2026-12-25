/* ==========================================================================
   ClearPulse Unified AJAX Cart, Bundle Checkout & Sticky ATC Controller
   - Uses /cart/add.js + Shopify Section Rendering API (cart-drawer, cart-icon-bubble)
   - Preserves StandardEvents & PUB_SUB_EVENTS for Meta/TikTok Pixel accuracy
   - Guarantees a single slide-out AJAX cart drawer across desktop & mobile
   ========================================================================== */

(function () {
  if (window.ClearPulseCart) return;

  async function fetchFreshSections() {
    const url = `${window.routes.cart_url}?sections=cart-drawer,cart-icon-bubble`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('Unable to refresh cart drawer.');
    return res.json();
  }

  async function applyDiscountCode(code) {
    const cleanCode = (code || '').trim();
    if (!cleanCode) return;
    try {
      await fetch(`/discount/${encodeURIComponent(cleanCode)}`, {
        method: 'GET',
        credentials: 'same-origin',
      });
    } catch (err) {
      console.warn('ClearPulse: Could not pre-apply discount code:', err);
    }
  }

  function dispatchStandardCartAdd(items) {
    const { CartLinesUpdateEvent } = window.StandardEvents || {};
    if (!CartLinesUpdateEvent) return null;

    const deferred = CartLinesUpdateEvent.createPromise();
    const lines = items.map((item) => ({
      merchandiseId: String(item.id),
      quantity: Number(item.quantity) || 1,
    }));

    document.dispatchEvent(
      new CartLinesUpdateEvent({
        action: 'add',
        context: 'product',
        lines,
        promise: deferred.promise,
      })
    );
    return deferred;
  }

  function resolveStandardCartAdd(deferred) {
    if (!deferred) return;
    const { CartLinesUpdateEvent } = window.StandardEvents || {};
    if (!CartLinesUpdateEvent) return;

    fetch(`${window.routes.cart_url}.json`)
      .then((res) => res.json())
      .then((cart) => {
        if (!cart?.currency) {
          deferred.reject(new Error('Missing currency in cart response'));
          return;
        }
        deferred.resolve({ cart: CartLinesUpdateEvent.createCartFromAjaxResponse(cart) });
      })
      .catch((err) => deferred.reject(err));
  }

  const ClearPulseCart = {
    async addItems(items, options = {}) {
      const {
        triggerElement = null,
        discountCode = '',
        redirectToCheckout = false,
        openDrawer = true,
      } = options;

      const validItems = (items || [])
        .map((item) => ({
          id: Number(item.id),
          quantity: Number(item.quantity) || 1,
        }))
        .filter((item) => Number.isFinite(item.id) && item.id > 0);

      if (!validItems.length) {
        throw new Error('No purchasable product variants were found.');
      }

      const cartDrawer = document.querySelector('cart-drawer');
      const sectionIds = cartDrawer
        ? cartDrawer.getSectionsToRender().map((section) => section.id)
        : ['cart-drawer', 'cart-icon-bubble'];

      if (cartDrawer && triggerElement) {
        cartDrawer.setActiveElement(triggerElement);
      }

      const deferred = dispatchStandardCartAdd(validItems);

      const payload = {
        items: validItems,
        sections: sectionIds,
        sections_url: window.location.pathname,
      };

      const addUrl = window.routes.cart_add_url.endsWith('.js')
        ? window.routes.cart_add_url
        : `${window.routes.cart_add_url}.js`;

      const response = await fetch(addUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (!response.ok || data.status) {
        const errorMessage = data.description || data.message || window.cartStrings?.error || 'Could not add item to cart.';
        deferred?.reject(new Error(errorMessage));
        throw new Error(errorMessage);
      }

      resolveStandardCartAdd(deferred);

      const cleanDiscount = (discountCode || '').trim();
      if (cleanDiscount) {
        await applyDiscountCode(cleanDiscount);
      }

      if (redirectToCheckout) {
        const checkoutUrl = cleanDiscount
          ? `/discount/${encodeURIComponent(cleanDiscount)}?redirect=/checkout`
          : '/checkout';
        window.location.href = checkoutUrl;
        return data;
      }

      if (!cartDrawer) {
        window.location.href = window.routes.cart_url;
        return data;
      }

      let renderedPayload = data;
      if (!data.sections || !data.sections['cart-drawer']) {
        const freshSections = await fetchFreshSections();
        renderedPayload = { ...data, sections: freshSections };
      }

      if (typeof publish === 'function' && typeof PUB_SUB_EVENTS !== 'undefined') {
        publish(PUB_SUB_EVENTS.cartUpdate, {
          source: 'clearpulse-ajax',
          cartData: renderedPayload,
        });
      }

      cartDrawer.renderContents(renderedPayload, { openDrawer });
      return renderedPayload;
    },
  };

  window.ClearPulseCart = ClearPulseCart;

  /* ------------------------------------------------------------------------
     1. Delegated Click Handlers: Quick Add, Bundle Add, Variant Swatches, Upsells
     ------------------------------------------------------------------------ */
  document.addEventListener('click', async (event) => {
    // Hero Real-Product Finish Preview Toggle (Black / White)
    const heroFinishBtn = event.target.closest('[data-cp-hero-finish]');
    if (heroFinishBtn) {
      const stage = heroFinishBtn.closest('[data-cp-hero-stage]');
      const img = stage?.querySelector('[data-cp-hero-img]');
      if (stage && img) {
        stage.querySelectorAll('[data-cp-hero-finish]').forEach((btn) => {
          btn.setAttribute('aria-pressed', btn === heroFinishBtn ? 'true' : 'false');
        });
        const nextSrc = heroFinishBtn.dataset.cpHeroFinish;
        if (nextSrc) {
          img.removeAttribute('srcset');
          img.src = nextSrc;
          if (heroFinishBtn.dataset.cpHeroFinishAlt) {
            img.alt = heroFinishBtn.dataset.cpHeroFinishAlt;
          }
        }
      }
      return;
    }

    // Bundle Finish Swatch Selector (Black / White)
    const swatch = event.target.closest('[data-cp-bundle-variant]');
    if (swatch) {
      const root = swatch.closest('[data-cp-bundle-root]');
      if (!root) return;
      root.querySelectorAll('[data-cp-bundle-variant]').forEach((btn) => {
        btn.setAttribute('aria-pressed', btn === swatch ? 'true' : 'false');
      });
      const finishLabel = root.querySelector('[data-cp-selected-finish]');
      if (finishLabel && swatch.dataset.cpVariantTitle) {
        finishLabel.textContent = swatch.dataset.cpVariantTitle;
      }
      const addButton = root.querySelector('[data-cp-bundle-add]');
      if (addButton && swatch.dataset.cpBundleVariant) {
        addButton.dataset.primaryVariant = swatch.dataset.cpBundleVariant;
      }
      const podImg = root.querySelector('[data-cp-bundle-pod-img]');
      if (podImg && swatch.dataset.cpVariantImg) {
        podImg.removeAttribute('srcset');
        podImg.src = swatch.dataset.cpVariantImg;
      }
      return;
    }

    // Complete Care Kit Bundle Add Button
    const bundleBtn = event.target.closest('[data-cp-bundle-add]');
    if (bundleBtn) {
      event.preventDefault();
      if (bundleBtn.disabled || bundleBtn.classList.contains('is-loading')) return;

      const root = bundleBtn.closest('[data-cp-bundle-root]');
      const errorEl = root?.querySelector('[data-cp-bundle-error]');
      if (errorEl) {
        errorEl.hidden = true;
        errorEl.textContent = '';
      }

      const mode = bundleBtn.dataset.bundleMode || 'individual_items';
      const primaryId = bundleBtn.dataset.primaryVariant;
      const secondaryIds = (bundleBtn.dataset.secondaryVariants || '')
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);

      const items = [];
      if (primaryId) items.push({ id: primaryId, quantity: 1 });
      if (mode === 'individual_items') {
        secondaryIds.forEach((id) => items.push({ id, quantity: 1 }));
      }

      bundleBtn.classList.add('is-loading');
      bundleBtn.disabled = true;

      try {
        await ClearPulseCart.addItems(items, {
          triggerElement: bundleBtn,
          discountCode: bundleBtn.dataset.discountCode || '',
          redirectToCheckout: bundleBtn.dataset.redirectCheckout === 'true',
          openDrawer: true,
        });
      } catch (err) {
        if (errorEl) {
          errorEl.textContent = err.message || 'Unable to add bundle to cart.';
          errorEl.hidden = false;
        }
      } finally {
        bundleBtn.classList.remove('is-loading');
        bundleBtn.disabled = false;
      }
      return;
    }

    // Routine Grid Quick-Add Button
    const quickAddBtn = event.target.closest('[data-cp-quick-add]');
    if (quickAddBtn) {
      event.preventDefault();
      if (quickAddBtn.disabled || quickAddBtn.classList.contains('is-loading')) return;

      const variantId = quickAddBtn.dataset.cpQuickAdd;
      quickAddBtn.classList.add('is-loading');
      quickAddBtn.disabled = true;

      try {
        await ClearPulseCart.addItems([{ id: variantId, quantity: 1 }], {
          triggerElement: quickAddBtn,
          openDrawer: true,
        });
      } catch (err) {
        console.error('ClearPulse Quick Add failed:', err);
      } finally {
        quickAddBtn.classList.remove('is-loading');
        quickAddBtn.disabled = false;
      }
      return;
    }

    // Cart Drawer "Pairs Well With" One-Click Upsell
    const upsellBtn = event.target.closest('[data-cp-cart-upsell-add]');
    if (upsellBtn) {
      event.preventDefault();
      if (upsellBtn.disabled) return;

      const variantId = upsellBtn.dataset.cpCartUpsellAdd;
      const originalLabel = upsellBtn.textContent;
      upsellBtn.disabled = true;
      upsellBtn.textContent = 'Adding…';

      try {
        await ClearPulseCart.addItems([{ id: variantId, quantity: 1 }], {
          triggerElement: upsellBtn,
          openDrawer: true,
        });
      } catch (err) {
        upsellBtn.disabled = false;
        upsellBtn.textContent = originalLabel;
      }
      return;
    }

    // Product Page Sticky Add-to-Cart Button
    const stickySubmit = event.target.closest('[data-cp-sticky-submit]');
    if (stickySubmit) {
      event.preventDefault();
      if (stickySubmit.disabled || stickySubmit.classList.contains('is-loading')) return;

      const stickyBar = stickySubmit.closest('[data-cp-sticky-atc]');
      const sectionId = stickyBar?.dataset.sectionId;
      const mainProductForm = sectionId
        ? document.querySelector(`#MainProduct-${sectionId} product-form form, #ProductInfo-${sectionId} product-form form`)
        : document.querySelector('product-form form');

      const liveVariantId = mainProductForm?.querySelector('input[name="id"]')?.value || stickySubmit.dataset.variantId;
      const liveQtyInput = sectionId ? document.querySelector(`#Quantity-${sectionId}`) : null;
      const quantity = parseInt(liveQtyInput?.value, 10) || 1;

      stickySubmit.classList.add('is-loading');
      stickySubmit.disabled = true;

      try {
        await ClearPulseCart.addItems([{ id: liveVariantId, quantity }], {
          triggerElement: stickySubmit,
          openDrawer: true,
        });
      } catch (err) {
        console.error('ClearPulse Sticky ATC failed:', err);
      } finally {
        stickySubmit.classList.remove('is-loading');
        stickySubmit.disabled = false;
      }
    }
  });

  /* ------------------------------------------------------------------------
     2. Sticky Mobile-First Product ATC Bar Visibility & Live Variant Sync
     ------------------------------------------------------------------------ */
  function initStickyAtc() {
    const stickyBar = document.querySelector('[data-cp-sticky-atc]');
    if (!stickyBar) return;

    const sectionId = stickyBar.dataset.sectionId;
    const primaryBuyButton =
      document.querySelector(`#ProductSubmitButton-${sectionId}`) ||
      document.querySelector('main product-form [type="submit"]');

    if (primaryBuyButton && 'IntersectionObserver' in window) {
      const observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            const shouldShow = !entry.isIntersecting && entry.boundingClientRect.top < 0;
            stickyBar.classList.toggle('is-visible', shouldShow);
            stickyBar.setAttribute('aria-hidden', shouldShow ? 'false' : 'true');
          });
        },
        { threshold: 0 }
      );
      observer.observe(primaryBuyButton);
    }

    // Sync sticky bar whenever customer changes product variant (e.g., Matte Black <-> Matte White)
    if (typeof subscribe === 'function' && typeof PUB_SUB_EVENTS !== 'undefined') {
      subscribe(PUB_SUB_EVENTS.variantChange, (event) => {
        const variant = event?.data?.variant;
        if (!variant) return;

        const btn = stickyBar.querySelector('[data-cp-sticky-submit]');
        const btnLabel = btn?.querySelector('.cp-btn__label');
        const variantTitleEl = stickyBar.querySelector('[data-cp-sticky-variant-title]');
        const priceEl = stickyBar.querySelector('[data-cp-sticky-price]');

        if (btn) {
          btn.dataset.variantId = variant.id;
          btn.disabled = !variant.available;
          btn.setAttribute('aria-disabled', variant.available ? 'false' : 'true');
        }
        if (btnLabel) {
          btnLabel.textContent = variant.available
            ? window.variantStrings?.addToCart || 'Add to cart'
            : window.variantStrings?.soldOut || 'Sold out';
        }
        if (variantTitleEl && variant.title && variant.title !== 'Default Title') {
          variantTitleEl.textContent = variant.title;
        }
        if (priceEl && sectionId) {
          const livePrice = document.querySelector(`#price-${sectionId} .price-item--sale, #price-${sectionId} .price-item--regular`);
          if (livePrice) {
            priceEl.textContent = livePrice.textContent.trim();
          }
        }
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initStickyAtc);
  } else {
    initStickyAtc();
  }
})();
