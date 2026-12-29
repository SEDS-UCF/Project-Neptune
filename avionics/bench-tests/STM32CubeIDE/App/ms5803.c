#include "ms5803.h"
#include <stddef.h>
#include <stdbool.h>

#define MS5803_RESET_COMMAND       0x1EU
#define MS5803_PROM_READ_BASE      0xA0U
#define MS5803_ADC_READ_COMMAND    0x00U
#define MS5803_RESET_DELAY_MS  4U
#define MS5803_CONVERT_D1_OSR_4096  0x48U
#define MS5803_CONVERT_D2_OSR_4096  0x58U
#define MS5803_CONVERSION_DELAY_MS  10U

static int32_t verify_calibration_crc4(const BarometerCalibration* calibration);

static int32_t build_prom_read_command(uint8_t address, uint8_t* command)
{
	if (address > 7U || command == NULL) {
		return -1;
	}

	*command = MS5803_PROM_READ_BASE | (address << 1);

	return 0;
}

static uint16_t decode_prom_word(uint8_t high_byte, uint8_t low_byte)
{
    return ((uint16_t)high_byte << 8) | low_byte;
}

static uint32_t decode_adc_result(uint8_t high_byte, uint8_t middle_byte, uint8_t low_byte) {
	return ((uint32_t)high_byte << 16) | ((uint32_t) middle_byte << 8) | low_byte;
}

static int32_t read_adc_result(const BarometerContext* context, uint32_t* adc_result) {

	if (context == NULL || context->handle == NULL || context->send_command == NULL || context->read_response == NULL || adc_result == NULL) {
	        return -1;
	    }

	uint8_t response[3] = {0};

	const int32_t adc_command_status = context->send_command(context->handle, MS5803_ADC_READ_COMMAND);

	if (adc_command_status != 0) {
		return -2;
	}

	const int32_t adc_response_status = context->read_response(context->handle, response, 3U);

	if (adc_response_status != 0) {
		return -3;
	}

	*adc_result = decode_adc_result(response[0], response[1], response[2]);

	return 0;
}

static int32_t perform_conversion(const BarometerContext* context, uint8_t conversion_command, uint32_t* raw_measurement) {

	if (context == NULL || context->handle == NULL || context->send_command == NULL || context->read_response == NULL || context->delay_ms == NULL || raw_measurement == NULL) {
		return -1;
	}

	if (conversion_command != MS5803_CONVERT_D1_OSR_4096 && conversion_command != MS5803_CONVERT_D2_OSR_4096) {
		return -1;
	}

	const int32_t conversion_command_status = context->send_command(context->handle, conversion_command);

	if (conversion_command_status != 0) {
		return -2;
	}

	context->delay_ms(MS5803_CONVERSION_DELAY_MS);

	const int32_t adc_read_status = read_adc_result(context, raw_measurement);

	return adc_read_status;
}

int32_t ms5803_read_raw_measurements(const BarometerContext* context, BarometerRawMeasurements* measurements) {

	if (context == NULL || measurements == NULL) {
		return -1;
	}

	BarometerRawMeasurements temporary_measurements = {0};

	const int32_t pressure_conversion_status = perform_conversion(context, MS5803_CONVERT_D1_OSR_4096, &temporary_measurements.raw_pressure);

	if (pressure_conversion_status != 0) {
		return pressure_conversion_status;
	}

	const int32_t temperature_conversion_status = perform_conversion(context, MS5803_CONVERT_D2_OSR_4096, &temporary_measurements.raw_temperature);

	if (temperature_conversion_status != 0) {
			return temperature_conversion_status;
	}

	*measurements = temporary_measurements;

	return 0;

}

static int32_t read_prom_word(const BarometerContext* context, uint8_t address, uint16_t* word)
{
    if (context == NULL || context->handle == NULL || context->send_command == NULL || context->read_response == NULL || word == NULL) {
        return -1;
    }
    uint8_t command;
    uint8_t response[2];

    if (build_prom_read_command(address, &command) != 0) {
    	return -1;
    }

    if (context->send_command(context->handle, command) != 0) {
    	return -2;
    }

    if (context->read_response(context->handle, response, 2U) != 0) {
    	return -3;
    }

    *word = decode_prom_word(response[0], response[1]);

    return 0;

}

static int32_t read_all_prom_words(const BarometerContext* context, BarometerCalibration* calibration)
{
	if (context == NULL || calibration == NULL) {
		return -1;
	}

	BarometerCalibration temporary_calibration = {0};

	for (uint8_t address = 0U; address < 8U; ++address) {
		const int32_t status = read_prom_word(context, address, &temporary_calibration.prom_words[address]);

		if (status != 0) {
			return status;
		}
	}

	bool all_coefficients_zero = true;

	for (uint8_t address = 1U; address <= 6U; ++address) {
		if (temporary_calibration.prom_words[address] != 0U) {
			all_coefficients_zero = false;
			break;
		}
	}

	if (all_coefficients_zero) {
		return -5;
	}
	const int32_t crc_status = verify_calibration_crc4(&temporary_calibration);
	if (crc_status != 0) {
		return crc_status;
	}

	*calibration = temporary_calibration;


	return 0;
}

static uint8_t extract_stored_crc4(uint16_t prom_word_7)
{
	return (uint8_t)(prom_word_7 & 0x000FU);
}


static uint8_t calculate_crc4(BarometerCalibration calibration) {

	uint16_t remainder = 0U;
	calibration.prom_words[7] &= 0xFF00U;

	for (uint8_t byte_index = 0U; byte_index < 16U; ++byte_index)
	{
		const uint8_t word_index = byte_index / 2U;
		const uint16_t current_word = calibration.prom_words[word_index];
		uint8_t current_byte;
		if (byte_index % 2U == 0U) {
			//Process high byte
			current_byte = (uint8_t)(current_word >> 8);

		}
		else {
			//extract low byte
			current_byte = (uint8_t)(current_word & 0x00FFU);
		}

		remainder ^=  current_byte;

		for (uint8_t bit_index = 0U; bit_index < 8U; ++bit_index)
		{

			if ((remainder & 0x8000U) != 0U) {
				remainder = (uint16_t)((remainder << 1) ^ 0x3000U);
			}
			else {
				remainder = (uint16_t)(remainder << 1);
			}
		}
	}
	return (uint8_t)((remainder >> 12) & 0x000FU);
}


static int32_t verify_calibration_crc4(const BarometerCalibration* calibration) {
	if (calibration == NULL) {
		return -1;
	}

	const uint8_t stored_crc = extract_stored_crc4(calibration->prom_words[7]);

	const uint8_t calculated_crc = calculate_crc4(*calibration);

	if (stored_crc != calculated_crc) {
		return -4;
	}

	return 0;
}

int32_t ms5803_initialize(const BarometerContext* context, BarometerCalibration* calibration) {
	if (context == NULL || calibration == NULL || context->handle == NULL || context->send_command == NULL || context->read_response == NULL || context->delay_ms == NULL) {
		return -1;
	}

	const int32_t reset_command_status = context->send_command(context->handle, MS5803_RESET_COMMAND);

	if (reset_command_status != 0) {
		return -2;
	}

	context->delay_ms(MS5803_RESET_DELAY_MS);

	const int32_t prom_read_status = read_all_prom_words(context, calibration);

	return prom_read_status;

}

int32_t ms5803_compensate_measurements(const BarometerCalibration* calibration, const BarometerRawMeasurements* raw_measurements, BarometerMeasurements* measurements) {
	if (calibration == NULL || raw_measurements == NULL || measurements == NULL) {
		return -1;
	}

	const int64_t temperature_difference = (int64_t)raw_measurements->raw_temperature - (int64_t)calibration->prom_words[5] * 256;

	int64_t temperature_hundredths_c = 2000 + (temperature_difference * calibration->prom_words[6]) / 8388608LL;
	int64_t pressure_offset = calibration->prom_words[2] * 65536LL + (calibration->prom_words[4] * temperature_difference) / 128LL;
	int64_t pressure_sensitivity = calibration->prom_words[1] * 32768LL + (calibration->prom_words[3] * temperature_difference) / 256LL;

	int64_t temperature_correction = 0;
	int64_t pressure_offset_correction = 0;
	int64_t pressure_sensitivity_correction = 0;

	if (temperature_hundredths_c < 2000) {
		temperature_correction = (temperature_difference * temperature_difference) / 2147483648LL;
		const int64_t difference_from_20c = temperature_hundredths_c - 2000;

		const int64_t squared_difference = difference_from_20c * difference_from_20c;

		pressure_offset_correction = 3LL * squared_difference;
		pressure_sensitivity_correction = (7LL * squared_difference) / 8LL;
	}

	if (temperature_hundredths_c < -1500) {

	    const int64_t difference_from_negative_15c = temperature_hundredths_c + 1500;

	    pressure_sensitivity_correction += 2LL * difference_from_negative_15c * difference_from_negative_15c;

	}

	if (temperature_hundredths_c >= 4500) {

	    const int64_t difference_from_45c =
	        temperature_hundredths_c - 4500;

	    pressure_sensitivity_correction -=
	        (difference_from_45c * difference_from_45c) / 8LL;
	}

	temperature_hundredths_c -= temperature_correction;
	pressure_offset -= pressure_offset_correction;
	pressure_sensitivity -= pressure_sensitivity_correction;

	const int64_t pressure_pa = (((int64_t)raw_measurements->raw_pressure * pressure_sensitivity) / 2097152LL - pressure_offset) / 32768LL;

	measurements->pressure_pa = (float)pressure_pa;
	measurements->temperature_c = (float)temperature_hundredths_c / 100.0F;

	return 0;
}

