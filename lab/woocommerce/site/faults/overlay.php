<?php
/**
 * Plugin Name: JourneyGuard lab: a pop-up that cannot be closed
 * Description: Lab only. A newsletter pop-up covers the whole page one second after it opens. The script that should close it is missing, so the X does nothing.
 *
 * @package JourneyGuard\Lab
 */

add_action(
	'wp_footer',
	function () {
		?>
<div id="acme-offer" style="display:none;position:fixed;inset:0;z-index:2147483000;background:rgba(20,20,20,.92);color:#fff;text-align:center;padding-top:22vh">
	<span class="acme-offer-x" style="position:absolute;top:24px;right:32px;font-size:32px;cursor:pointer">&times;</span>
	<p style="font-size:28px">10% off your first order</p>
	<p><input type="email" placeholder="Your email" style="width:260px"> <button type="button">Send me the code</button></p>
</div>
<script>setTimeout(function () { document.getElementById('acme-offer').style.display = 'block'; }, 1000);</script>
<script src="<?php echo esc_url( content_url( 'plugins/acme-offer/close.js' ) ); ?>"></script>
		<?php
	}
);
