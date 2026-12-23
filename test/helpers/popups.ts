/** Windows that themes and plugins put over the page of a shop, whatever it runs on. */

/** An offer with a bare X, as many plugins print it. A visitor closes it. */
const OFFER = `<div id="acme-offer" style="position:fixed;inset:0;z-index:99999;background:#222;color:#fff;padding-top:20vh;text-align:center"><span class="acme-offer-x" style="position:absolute;top:20px;right:30px;font-size:30px;cursor:pointer">&times;</span><p>10% off your first order</p></div>
<script>document.querySelector('.acme-offer-x').addEventListener('click',function(){document.getElementById('acme-offer').remove();});</script>`;

/** A cart that slides over the page and has no way to close it. Its X takes the product out, and the empty cart closes. */
const SIDE_CART = `<div id="side-cart" style="position:fixed;inset:0;z-index:99999;background:#fff;padding:60px"><p>Mug <a href="#" class="remove-from-cart">&times;</a></p></div>
<script>document.querySelector('.remove-from-cart').addEventListener('click',function(e){e.preventDefault();document.getElementById('side-cart').remove();});</script>`;

/** The page with such a window in front, when the shop is in that mode. */
export const withPopup = (page: string, mode: string) => (mode.startsWith('popup') ? page.replace('</body>', `${OFFER}</body>`) : mode === 'side-cart' ? page.replace('</body>', `${SIDE_CART}</body>`) : page);
