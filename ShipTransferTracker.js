// ==UserScript==
// @name          Planets.nu - Ship Transfer Tracker Plugin
// @namespace     planetsnu/shipTransferTracker
// @version       1.0
// @date          2026-11-28
// @author        sphere300
// @description   Adds a column to the ship to foreign ship transfer screen that shows what the target ship will hold after this turn's transfers
// @include       http://planets.nu/*
// @include       http://play.planets.nu/*
// @include       http://test.planets.nu/*
// @include       https://mobile.planets.nu/*
// @include       https://planets.nu/*

// ==/UserScript==

/*
How it works:
When one of your ships transfers to a ship you do not own, the transfer screen shows your ship's cargo on the left
and this ship's transfer on the right. The plugin adds a yellow column to the right of the transfer column with, for
each cargo row, the sum of:
  the cargo already on the target ship  only known when the target's owner shares full info with you (a full
                                        alliance in a game with "allies share full info"). Otherwise it is left out
                                        and the total is marked with a grey "+?".
  this turn's transfers to the target   this ship's transfer plus the transfers to the same target from all your
                                        other ships this turn. Only your own transfers are known.
The total row shows the same sum over the cargo (and, when the target's cargo is known, the target's cargo hold).
The column updates with every change made on the transfer screen.

Change log:
1.0    Initial release [2026-11-28]
*/
function wrapper() { // wrapper for injection

	if (vgap.version < 3.0) {
		console.log("ShipTransferTracker plugin requires at least NU version 3.0. Plugin disabled.");
		return;
	}

	var plugin_version = 1.0;

	console.log("ShipTransferTracker plugin version: v" + plugin_version);

	var shipTransferTrackerPlugin =
	{
		/**
		 * processload: executed whenever a turn is loaded, hooks the transfer screen once
		 */
		processload: function () {
			vgap.plugins["shipTransferTrackerPlugin"].hookTransferScreen();
		},

		loaddashboard: function () {
		},

		showdashboard: function () {
		},

		showsummary: function () {
		},

		loadmap: function () {
		},

		showmap: function () {
		},

		draw: function () {
		},

		loadplanet: function () {
		},

		loadstarbase: function () {
		},

		loadship: function () {
		},

		/***************************************************************************************
		 * Custom plugin variables
		 ***************************************************************************************/

		version: plugin_version,
		hooked: false,

		color: "#ffff00",
		unknownColor: "#999",

		// transfer screen row id -> ship cargo field (the transfer field is "transfer" + field)
		rows: [
			{ id: "neu", field: "neutronium" },
			{ id: "dur", field: "duranium" },
			{ id: "tri", field: "tritanium" },
			{ id: "mol", field: "molybdenum" },
			{ id: "mc", field: "megacredits" },
			{ id: "supplies", field: "supplies" },
			{ id: "clans", field: "clans" },
			{ id: "fighters", field: "ammo" },
			{ id: "torpedo", field: "ammo" }
		],

		// fields that count towards the cargo hold, the same as the transfer screen's total row
		cargoFields: ["duranium", "tritanium", "molybdenum", "supplies", "clans", "ammo"],

		/***************************************************************************************
		 * Custom plugin methods
		 ***************************************************************************************/

		/**
		 * Wrap the transfer screen's renderScreen so the total column is added after every render.
		 * vgap.transferScreen is rebuilt on every load, so the prototype is wrapped (once).
		 */
		hookTransferScreen: function () {
			var plugin = vgap.plugins["shipTransferTrackerPlugin"];
			if (plugin.hooked || typeof vgapTransferScreen === "undefined")
				return;
			plugin.hooked = true;

			var originalRenderScreen = vgapTransferScreen.prototype.renderScreen;
			vgapTransferScreen.prototype.renderScreen = function () {
				var result = originalRenderScreen.apply(this, arguments);
				try {
					plugin.addTotalColumn(this);
				} catch (e) {
					console.log("ShipTransferTracker: failed to add the total column", e);
				}
				return result;
			};
		},

		/**
		 * Is the cargo on a foreign ship known (shared by an ally with full info)
		 */
		cargoKnown: function (ship) {
			return ship.ownerid == vgap.player.id || ship.fullinfo === true;
		},

		/**
		 * The sum of this turn's transfers to a foreign ship from all of the player's ships.
		 * The ship on the transfer screen uses the screen's live values.
		 */
		incomingTransfers: function (targetId, screen) {
			var plugin = vgap.plugins["shipTransferTrackerPlugin"];
			var sum = {};
			var fields = ["neutronium", "duranium", "tritanium", "molybdenum", "megacredits", "supplies", "clans", "ammo"];
			for (var f = 0; f < fields.length; f++)
				sum[fields[f]] = 0;

			// per ship transfers, for the hover breakdown
			sum.ships = [];

			for (var i = 0; i < vgap.myships.length; i++) {
				var ship = vgap.myships[i];
				var isScreenShip = ship.id == screen.from.id;
				if (!isScreenShip && !(ship.transfertargettype == 2 && ship.transfertargetid == targetId))
					continue;
				var values = {};
				for (var j = 0; j < fields.length; j++) {
					var value = plugin.toNumber(isScreenShip ? screen.to[fields[j]] : ship["transfer" + fields[j]]);
					values[fields[j]] = value;
					sum[fields[j]] += value;
				}
				sum.ships.push({ ship: ship, current: isScreenShip, values: values });
			}
			return sum;
		},

		/**
		 * The hover breakdown of a total: the target's cargo, then each of the player's ships transferring.
		 * fields is the list of cargo fields summed for this cell.
		 */
		breakdownHtml: function (title, fields, target, known, incoming) {
			var plugin = vgap.plugins["shipTransferTrackerPlugin"];
			var sumOf = function (obj) {
				var s = 0;
				for (var i = 0; i < fields.length; i++)
					s += plugin.toNumber(obj[fields[i]]);
				return s;
			};
			var line = function (label, value, style) {
				return "<tr" + (style ? " style='" + style + "'" : "") + "><td style='padding-right:12px;'>" + label +
					"</td><td style='text-align:right;'>" + value + "</td></tr>";
			};

			var esc = function (text) {
				return $("<div/>").text(text == null ? "" : String(text)).html();
			};

			var html = "<div style='font-weight:bold;margin-bottom:4px;'>" + esc(title) + "</div><table style='border-collapse:collapse;'>";
			var total = 0;

			if (known) {
				var onBoard = sumOf(target);
				total += onBoard;
				html += line("On " + target.id + ": " + esc(target.name), onBoard, "color:#ccc;");
			}
			else
				html += line("On " + target.id + ": " + esc(target.name), "?", "color:" + plugin.unknownColor + ";");

			var any = false;
			for (var s = 0; s < incoming.ships.length; s++) {
				var entry = incoming.ships[s];
				var amount = sumOf(entry.values);
				if (amount == 0 && !entry.current)
					continue;
				any = true;
				total += amount;
				html += line("+ " + entry.ship.id + ": " + esc(entry.ship.name) + (entry.current ? " (this ship)" : ""), amount);
			}
			if (!any)
				html += line("No transfers from your ships", "", "color:" + plugin.unknownColor + ";");

			html += line("Total", total + (known ? "" : " +?"), "border-top:1px solid #666;color:" + plugin.color + ";font-weight:bold;");
			html += "</table>";
			return html;
		},

		/**
		 * Show the hover popup next to a cell; the cell forwards clicks to its row so the row can still be selected
		 */
		attachPopup: function (cell, html, row) {
			cell.css({ "pointer-events": "auto", cursor: "default" }).removeAttr("title");
			cell.on("mouseenter", function () {
				var popup = $("#ShipTransferTrackerPopup");
				if (popup.length == 0)
					popup = $("<div id='ShipTransferTrackerPopup'></div>").css({
						position: "fixed",
						"z-index": 100000,
						background: "rgba(20,20,20,0.95)",
						border: "1px solid #666",
						"border-radius": "4px",
						padding: "6px 8px",
						color: "#fff",
						"font-size": "12px",
						"white-space": "nowrap",
						"pointer-events": "none"
					}).appendTo("body");
				if (!vgap.plugins["shipTransferTrackerPlugin"].popupWatch) {
					// closing the panel removes the cell without a mouseleave, so hide on any move off the cells
					vgap.plugins["shipTransferTrackerPlugin"].popupWatch = true;
					$(document).on("mousemove", function (e) {
						if (!$(e.target).closest(".ShipTransferTrackerTotal").length)
							$("#ShipTransferTrackerPopup").hide();
					});
				}
				popup.html(html).show();
				var rect = cell[0].getBoundingClientRect();
				var left = rect.right + 10;
				if (left + popup.outerWidth() > window.innerWidth)
					left = Math.max(0, rect.left - 10 - popup.outerWidth());
				var top = Math.min(rect.top, window.innerHeight - popup.outerHeight() - 4);
				popup.css({ left: left + "px", top: Math.max(0, top) + "px" });
			});
			cell.on("mouseleave", function () {
				$("#ShipTransferTrackerPopup").hide();
			});
			if (row)
				cell.on("click", function () { row.click(); });
		},

		/**
		 * Add the yellow total column to the right of the transfer column on a ship to foreign ship transfer
		 */
		addTotalColumn: function (screen) {
			var plugin = vgap.plugins["shipTransferTrackerPlugin"];
			// a re-render removes the hovered cell before its mouseleave fires
			$("#ShipTransferTrackerPopup").hide();
			if (screen.transferType != "shipToOther" || !screen.from || screen.from.transfertargettype != 2)
				return;

			var target = vgap.getShip(screen.to.id);
			if (!target)
				return;

			var known = plugin.cargoKnown(target);
			var incoming = plugin.incomingTransfers(target.id, screen);
			var form = $("#TransferScreen #tform");
			if (form.length == 0)
				return;

			var unknownMark = known ? "" : " <span style='font-size:10px;color:" + plugin.unknownColor + ";'>+?</span>";
			var tip = known ?
				"Cargo on " + target.name + " plus this turn's transfers from all your ships" :
				"This turn's transfers from all your ships (the cargo on " + target.name + " is not known)";

			// the column starts just right of the widest transfer value (its text, not its box)
			var columnLeft = plugin.valueTextRight(form) + plugin.gap;

			var cells = [];
			var firstRow = null;
			for (var i = 0; i < plugin.rows.length; i++) {
				var r = plugin.rows[i];
				var row = form.children("#" + r.id + ".formrow");
				if (row.length == 0)
					continue;
				var total = incoming[r.field] + (known ? plugin.toNumber(target[r.field]) : 0);
				var rowRect = plugin.textRect(row.children(".secondval")[0] || row[0]);
				var cell = plugin.addCell(rowRect, total + unknownMark, tip, columnLeft);
				var label = row.children("label").text().trim() || r.field;
				plugin.attachPopup(cell, plugin.breakdownHtml(label, [r.field], target, known, incoming), row);
				cells.push(cell);
				if (!firstRow)
					firstRow = rowRect;
			}

			// total row: the same sum over the cargo hold
			var cargoTotal = 0;
			for (var c = 0; c < plugin.cargoFields.length; c++) {
				var field = plugin.cargoFields[c];
				cargoTotal += incoming[field] + (known ? plugin.toNumber(target[field]) : 0);
			}
			var targetHull = vgap.getHull(target.hullid);
			var totalRow = form.children("#totalnolabel");
			if (totalRow.length > 0 && firstRow) {
				var hold = "";
				if (known && targetHull)
					hold = " <span style='font-size:11px;color:#999;'>/" + targetHull.cargo + "</span>";
				var totalCell = plugin.addCell(plugin.textRect(totalRow[0]), cargoTotal + unknownMark + hold, tip, columnLeft);
				plugin.attachPopup(totalCell, plugin.breakdownHtml("Cargo", plugin.cargoFields, target, known, incoming));
				cells.push(totalCell);
			}

			// header in the title row beside the target ship, in line with the column, with the target's max cargo and fuel
			if (firstRow) {
				var headerText = "Total";
				var headerTip = tip;
				if (targetHull) {
					headerText += " (" + targetHull.cargo + " cargo, " + targetHull.fueltank + " fuel)";
					headerTip = "Max cargo and max fuel of " + target.name;
				}
				var title = vgap.more.children(".MoreTitle").first();
				var targetImg = title.find("img").first();
				var header;
				if (targetImg.length > 0) {
					var imgRect = targetImg[0].getBoundingClientRect();
					header = plugin.addCell({ top: imgRect.top + window.pageYOffset, height: imgRect.height }, headerText,
						headerTip, columnLeft, title);
				}
				else
					header = plugin.addCell({ top: firstRow.top - 14, height: 14 }, headerText, tip, columnLeft);
			}

			// the header sits above the buttons, so only the rows push the buttons right
			plugin.clearTransferControl(cells);
			if (header)
				cells.push(header);
			plugin.fitPanel(cells);
		},

		// space in px between the transfer values, the column and the transfer buttons
		gap: 10,

		/**
		 * Page x of the right edge of the widest transfer value text (.secondval) in the form
		 */
		valueTextRight: function (form) {
			var right = 0;
			form.find(".formrow > .secondval").each(function () {
				var range = document.createRange();
				range.selectNodeContents(this);
				var rect = range.getBoundingClientRect();
				if (rect.width > 0)
					right = Math.max(right, rect.right + window.pageXOffset);
			});
			if (right == 0)
				right = form.offset().left + form.outerWidth();
			return right;
		},

		/**
		 * Page position (top, height) of an element's text, or of the element when it has no text
		 */
		textRect: function (el) {
			var rect = null;
			if (el.textContent && el.textContent.trim() != "") {
				var range = document.createRange();
				range.selectNodeContents(el);
				rect = range.getBoundingClientRect();
			}
			if (!rect || rect.height == 0)
				rect = el.getBoundingClientRect();
			return { top: rect.top + window.pageYOffset, height: rect.height };
		},

		/**
		 * Place a yellow cell on the transfer panel at page x pageLeft, vertically centred on rect.
		 * Cells go on the panel (not in the game's rows) so the game's own layout is left untouched.
		 */
		addCell: function (rect, html, tip, pageLeft, container) {
			var plugin = vgap.plugins["shipTransferTrackerPlugin"];
			var panel = container || vgap.more;
			if (panel.css("position") == "static")
				panel.css("position", "relative");
			var origin = panel.offset();

			var cell = $("<div class='ShipTransferTrackerTotal'></div>")
				.html(html)
				.attr("title", tip)
				.css({
					position: "absolute",
					left: Math.round(pageLeft - origin.left + panel.scrollLeft()) + "px",
					top: Math.round(rect.top - origin.top + panel.scrollTop()) + "px",
					height: Math.round(rect.height) + "px",
					"line-height": Math.round(rect.height) + "px",
					color: plugin.color,
					"white-space": "nowrap",
					"pointer-events": "none",
					"z-index": 1
				})
				.appendTo(panel);
			return cell;
		},

		/**
		 * Move the transfer buttons (#tcontrol) right when they overlap the column.
		 * The game builds a new #tcontrol on every render, so the shift does not add up.
		 */
		clearTransferControl: function (cells) {
			var plugin = vgap.plugins["shipTransferTrackerPlugin"];
			var control = $("#tcontrol");
			if (control.length == 0 || cells.length == 0 || !control.is(":visible"))
				return;
			var columnRight = 0, columnTop = Infinity, columnBottom = 0;
			for (var i = 0; i < cells.length; i++) {
				var o = cells[i].offset();
				columnRight = Math.max(columnRight, o.left + cells[i].outerWidth());
				columnTop = Math.min(columnTop, o.top);
				columnBottom = Math.max(columnBottom, o.top + cells[i].outerHeight());
			}
			// only when the buttons sit beside the rows (not above or below them, as in the mobile layout)
			var controlTop = control.offset().top;
			if (controlTop >= columnBottom || controlTop + control.outerHeight() <= columnTop)
				return;
			var shift = Math.ceil(columnRight + plugin.gap - control.offset().left);
			if (shift <= 0)
				return;
			var position = control.css("position");
			if (position == "relative") {
				control.css("left", ((parseFloat(control.css("left")) || 0) + shift) + "px");
			}
			else if (position == "absolute" || position == "fixed") {
				// the buttons may be anchored by "right", so pin them by "left" instead
				var left = control.position().left;
				control.css({ left: (left + shift) + "px", right: "auto" });
			}
			else {
				var margin = parseFloat(control.css("margin-left")) || 0;
				control.css("margin-left", (margin + shift) + "px");
			}
		},

		/**
		 * Widen the transfer panel when the column or the transfer buttons do not fit in it
		 */
		fitPanel: function (cells) {
			var plugin = vgap.plugins["shipTransferTrackerPlugin"];
			if (!vgap.more || vgap.more.length == 0 || cells.length == 0)
				return;
			var items = cells.slice();
			var control = $("#tcontrol");
			if (control.length > 0 && control.is(":visible"))
				items.push(control);
			var panelRight = vgap.more.offset().left + vgap.more.innerWidth();
			var needed = 0;
			for (var i = 0; i < items.length; i++) {
				var right = items[i].offset().left + items[i].outerWidth() + plugin.gap;
				needed = Math.max(needed, right - panelRight);
			}
			if (needed > 0)
				vgap.more.width(vgap.more.width() + Math.ceil(needed));
		},

		toNumber: function (value) {
			var n = Number(value);
			return isNaN(n) ? 0 : n;
		}

	}; //end shipTransferTrackerPlugin

	// register your plugin with NU
	vgap.registerPlugin(shipTransferTrackerPlugin, "shipTransferTrackerPlugin");

} //wrapper for injection

var script = document.createElement("script");
script.type = "application/javascript";
script.textContent = "(" + wrapper + ")();";

document.body.appendChild(script);
document.body.removeChild(script);
